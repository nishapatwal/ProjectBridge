import { notFound } from "next/navigation";
import Link from "next/link";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema } from "@/lib/briefs/schema";
import { isLatestBriefApprovedByClient } from "@/lib/briefs/approval";
import {
  clientMatchBadgeLabel,
  clientMatchingEmptyMessage,
  deriveClientMatchingState,
  selectCurrentClientVisibleMatches,
  type ClientVisibleMatch,
} from "@/lib/matching/client-results";
import { selectEligibleStudentProjects } from "@/lib/matching/pipeline";
import { validateSingleRelevanceAssessment } from "@/lib/mentor/matching-relevance";
import { ui, statusLabel, formatDateTime } from "@/lib/ui";
import { createServiceClient } from "@/lib/supabase/service";
import { RequestOverview } from "@/components/requests/request-overview";
import { RequestEditForm } from "@/components/requests/request-edit-form";
import { retryRequestSetupAction } from "../actions";

const SOURCE_LABELS: Record<string, { label: string; style: string; title: string }> = {
  demo_fallback: {
    label: "Demo fallback, not AI-generated",
    style: "bg-amber-950/40 text-amber-300",
    title: "This draft only restates what you typed. Fill in the gaps before approving.",
  },
  ai: {
    label: "AI-generated draft",
    style: "bg-indigo-950/40 text-indigo-300",
    title: "Review every field before approving. Unknown items should stay empty.",
  },
  manual: {
    label: "Includes your edits",
    style: "bg-slate-800 text-slate-300",
    title: "This version contains your own edits.",
  },
};

const CRITERION_LABELS: Record<string, string> = {
  technology: "Technology compatibility",
  domain: "Domain relevance",
  delivery: "Delivery history",
  availability: "Availability and timeline",
  maturity: "Project maturity",
};

const CLASS_STYLES: Record<string, { label: string; style: string }> = {
  strong: { label: "Strong match", style: "bg-emerald-950/50 text-emerald-300 border-emerald-500/30" },
  potential: { label: "Potential match", style: "bg-indigo-950/50 text-indigo-300 border-indigo-500/30" },
  weak: { label: "Weak match", style: "bg-slate-800 text-slate-300 border-slate-700" },
  needs_more_info: { label: "Needs more information", style: "bg-amber-950/50 text-amber-300 border-amber-500/30" },
  critical_gap: { label: "Critical requirement not met", style: "bg-red-950/50 text-red-300 border-red-500/30" },
};

type StoredCriterion = {
  key: string;
  score: number;
  weight: number;
  known: boolean;
  evidence: string[];
  missing: string[];
};

function BulletList({ title, items, tone }: { title: string; items?: string[]; tone: string }) {
  if (!items || items.length === 0) return null;
  return (
    <div>
      <p className={`text-xs font-semibold uppercase tracking-wider ${tone}`}>{title}</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-300">
        {items.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

export default async function ClientRequestPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { error?: string; notice?: string; edit?: string };
}) {
  const { supabase, user } = await requireRole("client");
  if (!z.string().uuid().safeParse(params.id).success) notFound();

  const { data: request } = await supabase
    .from("client_requests")
    .select("id, title, status, created_by, created_at, updated_at, deadline, budget_note, raw_problem_description, matching_brief_id, matching_completed_at")
    .eq("id", params.id)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!request) notFound();

  const [{ data: reviewEvents }, { data: notifications }, { data: requestVersions }] = await Promise.all([
    supabase
      .from("mentor_request_reviews")
      .select("id, event_type, feedback, created_at")
      .eq("client_request_id", request.id)
      .in("event_type", ["approved", "rejected", "revision_requested", "feedback"])
      .order("created_at", { ascending: false }),
    supabase
      .from("notifications")
      .select("id, title, body, created_at, read_at")
      .eq("client_request_id", request.id)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase
      .from("client_request_versions")
      .select("version, snapshot, created_at")
      .eq("client_request_id", request.id)
      .order("version", { ascending: false }),
  ]);

  if (searchParams.edit === "1" && request.status !== "closed") {
    return <RequestEditForm request={request} error={searchParams.error} />;
  }

  const { data: versions, error: briefQueryError } = await supabase
    .from("project_briefs")
    .select("id, version, content, source, approval_status, approved_by, approved_at, created_at")
    .eq("client_request_id", request.id)
    .order("version", { ascending: false });

  const latest = versions?.[0];
  const parsedBrief = latest ? briefSchema.safeParse(latest.content) : null;
  const latestBriefApproved = Boolean(
    latest
      && parsedBrief?.success
      && isLatestBriefApprovedByClient(versions ?? [], user.id),
  );

  let matchRows: Array<ClientVisibleMatch & {
    criterion_scores: unknown;
    strengths: string[];
    gaps: string[];
    unknowns: string[];
    critical_flags: string[];
    completeness: number;
    scoring_version: string;
    student_project_id: string;
    projectTitle: string;
    projectTechnologies: string[];
  }> = [];
  const matchingGenerated = Boolean(
    latest && request.matching_brief_id === latest.id && request.matching_completed_at,
  );
  const matchingAttemptFailed = Boolean(
    latest && request.matching_brief_id === latest.id && !request.matching_completed_at,
  );
  let eligibleProjectIds = new Set<string>();
  let totalLatestResultCount: number | null = matchingGenerated ? null : 0;
  let eligibleLatestResultCount = 0;
  let pendingReviewCount: number | null = matchingGenerated ? null : 0;
  let resultsQueryFailed = false;

  if (!briefQueryError && latest && parsedBrief?.success && latestBriefApproved && matchingGenerated) {
    // The owner and approved brief are verified first; privileged project metadata stays server-side.
    const service = createServiceClient();
    const [visibleResult, resultInventory] = await Promise.all([
      supabase.from("match_results")
        .select("id, brief_id, student_project_id, mentor_status, score, classification, criterion_scores, strengths, gaps, unknowns, critical_flags, completeness, scoring_version")
        .eq("client_request_id", request.id).eq("brief_id", latest.id).eq("mentor_status", "approved"),
      service.from("match_results")
        .select("student_project_id, mentor_status, criterion_scores, project:student_projects!inner(id, title, summary, domain, capabilities, technologies, is_demo, archived_at)")
        .eq("client_request_id", request.id).eq("brief_id", latest.id),
    ]);
    resultsQueryFailed = Boolean(visibleResult.error || resultInventory.error);
    const allResultRows = resultInventory.data ?? [];
    const activeRealProjects = selectEligibleStudentProjects(allResultRows.flatMap((row) => row.project));
    const activeRealProjectById = new Map(activeRealProjects.map((project) => [project.id, project]));
    const relevantProjectIds = new Set(Array.from(activeRealProjectById.values())
      .filter((project) => {
        const resultRow = allResultRows.find((row) => row.student_project_id === project.id);
        const storedScores = resultRow?.criterion_scores as { aiRelevance?: unknown } | null;
        return validateSingleRelevanceAssessment(storedScores?.aiRelevance, {
          id: project.id,
          title: project.title,
          summary: project.summary,
          domain: project.domain,
          capabilities: project.capabilities ?? [],
          technologies: project.technologies ?? [],
        })?.is_relevant === true;
      })
      .map((project) => project.id));
    eligibleProjectIds = relevantProjectIds;
    const eligibleRows = allResultRows.filter((row) => eligibleProjectIds.has(row.student_project_id));
    matchRows = resultsQueryFailed ? [] : (visibleResult.data ?? []).flatMap((row) => {
      const project = activeRealProjectById.get(row.student_project_id);
      return project ? [{
        ...row,
        projectTitle: project.title,
        projectTechnologies: project.technologies ?? [],
      }] : [];
    });
    totalLatestResultCount = resultsQueryFailed ? null : allResultRows.length;
    eligibleLatestResultCount = eligibleRows.length;
    pendingReviewCount = resultsQueryFailed
      ? null
      : eligibleRows.filter((row) => row.mentor_status === "pending").length;
  }

  const selectedMatches = latest
    ? selectCurrentClientVisibleMatches(matchRows, latest.id, eligibleProjectIds)
    : { visibleRows: [], displayedMatches: [] };
  const matchingView = deriveClientMatchingState({
    briefQueryFailed: Boolean(briefQueryError),
    hasBrief: Boolean(latest),
    briefValid: Boolean(parsedBrief?.success),
    briefApproved: latestBriefApproved,
    resultsQueryFailed,
    visibleMatchCount: selectedMatches.visibleRows.length,
    displayedMatchCount: selectedMatches.displayedMatches.length,
    eligibleLatestResultCount,
    totalLatestResultCount,
    pendingReviewCount,
    matchingGenerated,
    matchingAttemptFailed,
  });
  const matches = [...selectedMatches.displayedMatches].sort((a, b) => {
    const aCritical = a.classification === "critical_gap" ? 1 : 0;
    const bCritical = b.classification === "critical_gap" ? 1 : 0;
    if (aCritical !== bCritical) return aCritical - bCritical;
    return Number(b.score) - Number(a.score);
  });
  const requestBadge = latestBriefApproved || request.status === "matched"
    ? clientMatchBadgeLabel(request.status, matchingView.state)
    : statusLabel(request.status);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <span className={ui.badge}>{requestBadge}</span>
        <h1 className={`mt-2 ${ui.title}`}>{request.title}</h1>
      </div>

      <RequestOverview request={request} matchingReviewProgress={matchingView.reviewProgress} />

      {requestVersions && requestVersions.length > 0 && (
        <details className={ui.card}>
          <summary className="cursor-pointer text-sm font-medium text-slate-200">
            Request history ({requestVersions.length} saved {requestVersions.length === 1 ? "version" : "versions"})
          </summary>
          <ol className="mt-4 space-y-3">
            {requestVersions.map((version) => {
              const snapshot = version.snapshot as { title?: string; raw_problem_description?: string };
              return (
                <li key={version.version} className="border-l border-slate-700 pl-3">
                  <p className="text-sm font-medium text-white">Version {version.version}: {snapshot.title ?? "Request"}</p>
                  <p className="text-xs text-slate-500">Saved {formatDateTime(version.created_at)}</p>
                  <p className="mt-1 whitespace-pre-wrap text-sm text-slate-300">{snapshot.raw_problem_description}</p>
                </li>
              );
            })}
          </ol>
        </details>
      )}

      {notifications && notifications.length > 0 && (
        <section className={`${ui.card} space-y-3`}>
          <h2 className="text-lg font-semibold text-white">Notifications</h2>
          {notifications.map((notification) => (
            <article key={notification.id} className="border-t border-slate-800 pt-3 first:border-0 first:pt-0">
              <p className="font-medium text-slate-200">{notification.title}</p>
              <p className="mt-1 text-sm text-slate-300">{notification.body}</p>
              <p className="mt-1 text-xs text-slate-500">{formatDateTime(notification.created_at)}</p>
            </article>
          ))}
        </section>
      )}

      {reviewEvents && reviewEvents.length > 0 && (
        <section className={`${ui.card} space-y-3`}>
          <h2 className="text-lg font-semibold text-white">Mentor feedback</h2>
          {reviewEvents.map((review) => (
            <article key={review.id} className="border-t border-slate-800 pt-3 first:border-0 first:pt-0">
              <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                {statusLabel(review.event_type)} · {formatDateTime(review.created_at)}
              </p>
              {review.feedback && <p className="mt-1 whitespace-pre-wrap text-sm text-slate-300">{review.feedback}</p>}
            </article>
          ))}
        </section>
      )}

      {searchParams.error && <p role="alert" className={ui.error}>{searchParams.error}</p>}
      {searchParams.notice && <p role="status" className={ui.notice}>{searchParams.notice}</p>}
      {request.status !== "closed" && !requestVersions?.some((version) => version.version === 1) && parsedBrief?.success && (
        <div className={`${ui.card} flex flex-wrap items-center justify-between gap-3`}>
          <p className="text-sm text-amber-200">The request history snapshot is missing. The brief is preserved.</p>
          <form action={retryRequestSetupAction}>
            <input type="hidden" name="requestId" value={request.id} />
            <button type="submit" className={ui.secondaryButton}>Retry request setup</button>
          </form>
        </div>
      )}

      {request.status === "closed" ? (
        <p className="text-sm text-slate-400">This request was withdrawn, so the brief is read-only.</p>
      ) : parsedBrief?.success ? (
        <section className={`${ui.card} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-white">Project brief · version {latest?.version}</h2>
              <p className="mt-1 text-xs text-slate-400">
                {latest && SOURCE_LABELS[latest.source]?.label} · {statusLabel(latest?.approval_status ?? "draft")}
              </p>
            </div>
            <Link href={`/client/requests/${request.id}/brief`} className={ui.secondaryButton}>Edit project brief</Link>
          </div>
          <h3 className="font-medium text-slate-100">{parsedBrief.data.title}</h3>
          <p className="whitespace-pre-wrap text-sm text-slate-300">{parsedBrief.data.problemSummary}</p>
          {parsedBrief.data.requiredTechnologies.length > 0 && (
            <p className="text-sm text-slate-400">
              Required technologies: {parsedBrief.data.requiredTechnologies.join(", ")}
            </p>
          )}
        </section>
      ) : (
        <div className="space-y-3">
          <p className="text-sm text-amber-200">
            {searchParams.error ?? "No valid brief is available yet. Your request is saved; complete its history and brief setup to continue."}
          </p>
          <form action={retryRequestSetupAction}>
            <input type="hidden" name="requestId" value={request.id} />
            <button type="submit" className={ui.secondaryButton}>Retry request setup</button>
          </form>
          <Link href={`/client/requests/${request.id}/brief`} className="ml-3 text-sm text-indigo-300 hover:text-indigo-200">
            Open project brief editor
          </Link>
        </div>
      )}

      {request.status !== "closed" && (
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-white">Matching projects</h2>
          {matches.length > 0 && (
            <p className="text-sm text-slate-400">
              {matches.length} evaluated project{matches.length === 1 ? "" : "s"} approved by a mentor.
            </p>
          )}
          {matchingView.reviewProgress === "pending" && matches.length > 0 && (
            <p className="rounded-md border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-200">
              Additional results for the latest approved brief are still awaiting mentor review.
            </p>
          )}

          {matches.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-700 p-6 text-sm text-slate-400">
              {clientMatchingEmptyMessage(matchingView.state)}
            </p>
          ) : (
            matches.map((match, index) => {
              const details = (match.criterion_scores ?? {}) as {
                projectTitle?: string;
                criteria?: StoredCriterion[];
                nextSteps?: string[];
              };
              const badge = CLASS_STYLES[match.classification] ?? CLASS_STYLES.weak;

              return (
                <article key={match.id} className={`${ui.card} space-y-4`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs uppercase tracking-wider text-slate-500">Rank {index + 1}</p>
                      <h3 className="text-lg font-semibold text-white">{match.projectTitle || details.projectTitle || "Student project"}</h3>
                      <span className={`mt-1.5 inline-block rounded border px-2.5 py-0.5 text-xs font-medium ${badge.style}`}>
                        {badge.label}
                      </span>
                    </div>
                    <div className="text-right">
                      <p className="text-3xl font-bold text-white">{Number(match.score).toFixed(1)}</p>
                      <p className="text-xs text-slate-500">
                        Data completeness {Math.round(Number(match.completeness) * 100)}%
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-400">
                    Project-listed technologies: {match.projectTechnologies.length > 0 ? match.projectTechnologies.join(", ") : "Not listed"}
                  </p>

                  <BulletList title="Critical requirement not met" items={match.critical_flags} tone="text-red-400" />

                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Score breakdown</p>
                    {(details.criteria ?? []).map((criterion) => (
                      <div key={criterion.key} className="rounded-md border border-slate-800/80 bg-slate-950/60 p-3">
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-200">
                            {CRITERION_LABELS[criterion.key] ?? criterion.key}{" "}
                            <span className="text-xs text-slate-500">(weight {criterion.weight}%)</span>
                          </span>
                          <span className="text-slate-300">
                            {criterion.score}/100{criterion.known ? "" : " · unknown"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-slate-800">
                          <div className="h-full bg-indigo-500" style={{ width: `${criterion.score}%` }} />
                        </div>
                        <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-400">
                          {criterion.evidence.map((item, i) => <li key={`e${i}`}>{item}</li>)}
                          {criterion.missing.map((item, i) => <li key={`m${i}`} className="text-amber-400">{item}</li>)}
                        </ul>
                      </div>
                    ))}
                  </div>

                  <BulletList title="Strengths" items={match.strengths} tone="text-emerald-400" />
                  <BulletList title="Gaps" items={match.gaps} tone="text-amber-400" />
                  <BulletList title="Unknown information" items={match.unknowns} tone="text-slate-400" />
                  <BulletList title="Recommended next steps" items={details.nextSteps} tone="text-indigo-400" />

                  <p className="border-t border-slate-800/80 pt-3 text-xs text-slate-500">
                    Scoring version {match.scoring_version}. Scores come from fixed rules, not from AI.
                  </p>
                </article>
              );
            })
          )}
        </section>
      )}

      {versions && versions.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold text-white">Version history</h2>
          <ul className="space-y-1 text-sm text-slate-400">
            {versions.map((version) => (
              <li key={version.version}>
                Version {version.version}: {version.approval_status}, source {version.source.replaceAll("_", " ")},{" "}
                {formatDateTime(version.created_at)}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
