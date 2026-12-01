import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema } from "@/lib/briefs/schema";
import { isLatestBriefApprovedByClient, requestStatusForLatestBrief } from "@/lib/briefs/approval";
import { formatDate, formatDateTime, ui, statusLabel } from "@/lib/ui";
import {
  claimRequestAction,
  decideMatchAction,
  decideRequestAction,
  analyzeRequestAction,
  analyzeMatchesAction,
  discoverRepositoriesAction,
  runMatchingAction,
} from "../actions";
import { getGitHubEvidence, type GitHubRepository } from "@/lib/github";
import { selectEligibleStudentProjects, splitMentorShortlist } from "@/lib/matching/pipeline";
import { validateSingleRelevanceAssessment } from "@/lib/mentor/matching-relevance";
import {
  matchExplanationSchema,
  repositoryRecommendationSchema,
  requestAnalysisSchema,
} from "@/lib/mentor/analysis";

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

type ProjectInfo = {
  id: string;
  owner_id: string | null;
  title: string;
  domain: string | null;
  capabilities: string[] | null;
  summary: string;
  technologies: string[] | null;
  maturity: string;
  github_url: string | null;
  demo_url: string | null;
  is_demo: boolean;
};

type StoredReview = {
  id: string;
  event_type: string;
  feedback: string | null;
  payload: Record<string, unknown>;
  created_at: string;
};

function Bullets({ title, items, tone }: { title: string; items?: string[]; tone: string }) {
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

const isWebLink = (value: string | null) => Boolean(value && /^https?:\/\//.test(value));

export default async function MentorRequestPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { error?: string; notice?: string };
}) {
  const { supabase, user } = await requireRole("mentor");
  if (!z.string().uuid().safeParse(params.id).success) notFound();

  const { data: request } = await supabase
    .from("client_requests")
    .select("id, title, status, assigned_mentor_id, created_by, mentor_note, raw_problem_description, intake, deadline, budget_note, created_at, updated_at, matching_brief_id, matching_completed_at")
    .eq("id", params.id)
    .maybeSingle();
  if (!request) notFound();

  const isMine = request.assigned_mentor_id === user.id;
  const open = request.status !== "closed";

  const [{ data: latestBrief }, { data: requestVersions }, { data: reviewRows }] = await Promise.all([
    supabase
      .from("project_briefs")
      .select("id, version, content, source, approval_status, approved_by, approved_at, created_at")
      .eq("client_request_id", request.id)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("client_request_versions")
      .select("version, snapshot, created_at")
      .eq("client_request_id", request.id)
      .order("version", { ascending: false })
      .limit(10),
    supabase
      .from("mentor_request_reviews")
      .select("id, event_type, feedback, payload, created_at")
      .eq("client_request_id", request.id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const brief = latestBrief ? briefSchema.safeParse(latestBrief.content) : null;
  const latestBriefApproved = isLatestBriefApprovedByClient(latestBrief ? [latestBrief] : [], request.created_by);
  const matchingCompletedForLatestBrief = Boolean(
    latestBrief && request.matching_brief_id === latestBrief.id && request.matching_completed_at,
  );
  const reviews = (reviewRows ?? []) as StoredReview[];

  const { data: matchRows, error: matchRowsError } = latestBrief?.id && latestBriefApproved && brief?.success
    && request.matching_brief_id === latestBrief.id && request.matching_completed_at
    ? await supabase.from("match_results").select("*")
        .eq("client_request_id", request.id)
        .eq("brief_id", latestBrief.id)
    : { data: [] };
  if (matchRowsError) {
    console.error("Mentor matching results could not be loaded", {
      stage: "mentor_match_result_lookup",
      category: matchRowsError.code ?? "database_error",
    });
  }

  const storedMatches = [...(matchRows ?? [])].sort((a, b) => {
    const aCritical = a.classification === "critical_gap" ? 1 : 0;
    const bCritical = b.classification === "critical_gap" ? 1 : 0;
    if (aCritical !== bCritical) return aCritical - bCritical;
    return Number(b.score) - Number(a.score);
  });

  const storedProjectIds = storedMatches.map((match) => match.student_project_id);
  const { data: storedProjectRows, error: storedProjectRowsError } = storedProjectIds.length
    ? await supabase
        .from("student_projects")
        .select("id, owner_id, title, domain, capabilities, summary, technologies, maturity, github_url, demo_url, is_demo, archived_at")
        .in("id", storedProjectIds)
    : { data: [] };
  if (storedProjectRowsError) {
    console.error("Mentor matching projects could not be loaded", {
      stage: "mentor_student_project_lookup",
      category: storedProjectRowsError.code ?? "database_error",
    });
  }
  const matchingResultsQueryFailed = Boolean(matchRowsError || storedProjectRowsError);
  const projectRows = selectEligibleStudentProjects(storedProjectRows ?? []);
  const eligibleProjectIds = new Set(projectRows.map((project) => project.id));
  const projectByCandidateId = new Map(projectRows.map((project) => [project.id, project]));
  const matches = storedMatches.filter((match) => {
    if (!eligibleProjectIds.has(match.student_project_id)) return false;
    const project = projectByCandidateId.get(match.student_project_id);
    const storedScores = match.criterion_scores as { aiRelevance?: unknown } | null;
    const aiAssessment = project
      ? validateSingleRelevanceAssessment(storedScores?.aiRelevance, {
        id: project.id,
        title: project.title,
        summary: project.summary,
        domain: project.domain,
        capabilities: project.capabilities ?? [],
        technologies: project.technologies ?? [],
      })
      : null;
    return aiAssessment?.is_relevant === true;
  });
  const projectIds = matches.map((match) => match.student_project_id);
  const orderedProjectRows = [...(projectRows ?? [])].sort(
    (a, b) => projectIds.indexOf(a.id) - projectIds.indexOf(b.id),
  );
  const projectById = new Map<string, ProjectInfo>(
    orderedProjectRows.map((row): [string, ProjectInfo] => [row.id, row]),
  );

  const ownerIds = Array.from(new Set((projectRows ?? []).flatMap((project) => project.owner_id ? [project.owner_id] : [])));
  const { data: profiles } = ownerIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", ownerIds)
    : { data: [] };
  const { data: studentProfiles } = ownerIds.length
    ? await supabase.from("student_profiles").select("profile_id, university, major, skills, bio").in("profile_id", ownerIds)
    : { data: [] };
  const profileById = new Map((profiles ?? []).map((profile) => [profile.id, profile.full_name]));
  const studentProfileById = new Map((studentProfiles ?? []).map((profile) => [profile.profile_id, profile]));
  const githubEvidence = new Map<string, GitHubRepository | string>();
  await Promise.all(orderedProjectRows.slice(0, 5).map(async (project) => {
    if (!project.github_url || project.is_demo) return;
    const result = await getGitHubEvidence(project.github_url);
    githubEvidence.set(project.id, result.ok ? result.data : result.error);
  }));

  const { shortlist, others } = splitMentorShortlist(matches);

  const renderCard = (match: (typeof matches)[number], rank: number) => {
    const details = (match.criterion_scores ?? {}) as {
      projectTitle?: string;
      criteria?: StoredCriterion[];
      nextSteps?: string[];
      aiRelevance?: {
        relevance_score: number;
        domain_alignment: string;
        functional_alignment: string;
        matched_requirements: string[];
        missing_requirements: string[];
        critical_gaps: string[];
        reason: string;
        evidence: Array<{ source: string; quote: string }>;
      };
    };
    const badge = CLASS_STYLES[match.classification] ?? CLASS_STYLES.weak;
    const project = projectById.get(match.student_project_id);
    const github = githubEvidence.get(match.student_project_id);

    return (
      <article key={match.id} className={`${ui.card} space-y-4`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs uppercase tracking-wider text-slate-500">Rank {rank}</p>
            <h3 className="text-lg font-semibold text-white">{details.projectTitle ?? "Student project"}</h3>
            <span className={`mt-1.5 inline-block rounded border px-2.5 py-0.5 text-xs font-medium ${badge.style}`}>
              {badge.label}
            </span>
          </div>
          <div className="text-right">
            <p className="text-3xl font-bold text-white">{Number(match.score).toFixed(1)}</p>
            <p className="text-xs text-slate-500">Data completeness {Math.round(Number(match.completeness) * 100)}%</p>
          </div>
        </div>

        {project && (
          <div className="space-y-2 rounded-md border border-slate-800 bg-slate-950/60 p-3 text-sm">
            {project.is_demo && <p className="text-xs text-amber-300">Sample project, not a real student submission.</p>}
            <p className="font-medium text-white">{project.owner_id ? profileById.get(project.owner_id) ?? "Student profile unavailable" : "Sample project"}</p>
            {project.owner_id && studentProfileById.get(project.owner_id) && (
              <p className="text-xs text-slate-400">
                {[studentProfileById.get(project.owner_id)?.university, studentProfileById.get(project.owner_id)?.major]
                  .filter(Boolean).join(" · ")}
              </p>
            )}
            {project.owner_id && studentProfileById.get(project.owner_id)?.bio && (
              <p className="text-xs text-slate-400">{studentProfileById.get(project.owner_id)?.bio}</p>
            )}
            {project.domain && <p className="text-xs text-slate-400">Domain: {project.domain}</p>}
            <p className="text-slate-300">{project.summary}</p>
            <div className="flex flex-wrap gap-1.5">
              {(project.technologies ?? []).map((tech) => (
                <span key={tech} className="rounded border border-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {tech}
                </span>
              ))}
            </div>
            <p className="text-xs text-slate-500">Self-reported stage: {project.maturity.replace("_", " ")}</p>
            {project.capabilities && project.capabilities.length > 0 && (
              <p className="text-xs text-slate-400">Listed capabilities: {project.capabilities.join(", ")}</p>
            )}
            <div className="flex flex-wrap gap-4">
              {isWebLink(project.github_url) && (
                <a href={project.github_url ?? ""} target="_blank" rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300">
                  GitHub repository (unverified)
                </a>
              )}
              {isWebLink(project.demo_url) && (
                <a href={project.demo_url ?? ""} target="_blank" rel="noopener noreferrer"
                  className="text-indigo-400 hover:text-indigo-300">
                  Live demo (unverified)
                </a>
              )}
              {!isWebLink(project.github_url) && !isWebLink(project.demo_url) && !project.is_demo && (
                <span className="text-xs text-amber-300">No link provided.</span>
              )}
            </div>
            {github && typeof github !== "string" && (
              <div className="border-t border-slate-800 pt-2 text-xs text-slate-300">
                <p className="font-medium text-emerald-300">Live GitHub evidence · {github.full_name}</p>
                <p>{github.description ?? "No repository description"} · {github.language ?? "Language not reported"} · {github.stargazers_count} stars</p>
                <p>Languages: {Object.keys(github.languages).join(", ") || "Unavailable"}</p>
                {github.topics.length > 0 && <p>Topics: {github.topics.join(", ")}</p>}
                <p>Last repository update: {formatDate(github.updated_at)}</p>
                {github.readmeExcerpt ? (
                  <details><summary className="cursor-pointer text-xs text-indigo-300">README excerpt</summary>
                    <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap text-xs text-slate-400">{github.readmeExcerpt}</pre>
                  </details>
                ) : <p className="text-amber-300">README content unavailable.</p>}
              </div>
            )}
            {typeof github === "string" && <p className="text-xs text-amber-300">GitHub evidence unavailable: {github}</p>}
          </div>
        )}

        <Bullets title="Critical requirement not met" items={match.critical_flags} tone="text-red-400" />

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

        <Bullets title="Strengths" items={match.strengths} tone="text-emerald-400" />
        <Bullets title="Gaps" items={match.gaps} tone="text-amber-400" />
        <Bullets title="Unknown information" items={match.unknowns} tone="text-slate-400" />
        {details.aiRelevance && (
          <section className="space-y-2 rounded-md border border-indigo-500/20 bg-indigo-950/20 p-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
              Gemini relevance estimate: {details.aiRelevance.relevance_score}/100 · advisory only
            </p>
            <p className="text-sm text-slate-300">Domain: {details.aiRelevance.domain_alignment} · Functional: {details.aiRelevance.functional_alignment}</p>
            <p className="text-sm text-slate-300">{details.aiRelevance.reason}</p>
            <Bullets title="AI-supported requirements" items={details.aiRelevance.matched_requirements} tone="text-emerald-300" />
            <Bullets title="AI-identified missing requirements" items={details.aiRelevance.missing_requirements} tone="text-amber-300" />
            <Bullets title="AI-identified critical gaps" items={details.aiRelevance.critical_gaps} tone="text-red-300" />
            <Bullets title="Quoted project evidence" items={details.aiRelevance.evidence.map(({ source, quote }) => `${source}: “${quote}”`)} tone="text-slate-400" />
          </section>
        )}
        <Bullets title="Recommended next steps" items={details.nextSteps} tone="text-indigo-400" />

        <p className="border-t border-slate-800/80 pt-3 text-xs text-slate-500">
          Scoring version {match.scoring_version}. Scores come from fixed rules, not from AI.
        </p>

        {match.mentor_status !== "pending" ? (
          <p className="text-sm text-slate-300">Your decision: {match.mentor_status}</p>
        ) : isMine && open && latestBrief?.approval_status === "approved" && brief?.success
          && !["rejected", "revision_requested"].includes(request.status)
          && match.classification !== "critical_gap" ? (
          <div className="flex flex-wrap gap-3">
            {(["approved", "rejected"] as const).map((decision) => (
              <form key={decision} action={decideMatchAction}>
                <input type="hidden" name="matchId" value={match.id} />
                <input type="hidden" name="requestId" value={request.id} />
                <input type="hidden" name="decision" value={decision} />
                <button type="submit" className={decision === "approved" ? ui.primaryButton : ui.secondaryButton}>
                  {decision === "approved" ? "Approve match" : "Reject"}
                </button>
              </form>
            ))}
          </div>
        ) : null}
      </article>
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <span className={ui.badge}>{statusLabel(requestStatusForLatestBrief(
          request.status,
          latestBriefApproved,
          Boolean(request.assigned_mentor_id),
        ))}</span>
        <h1 className={`mt-2 ${ui.title}`}>{request.title}</h1>
      </div>

      {searchParams.error && <p role="alert" className={ui.error}>{searchParams.error}</p>}
      {searchParams.notice && <p role="status" className={ui.notice}>{searchParams.notice}</p>}
      {!open && <p className="text-sm text-slate-400">The client withdrew this request.</p>}

      {open && !request.assigned_mentor_id && (
        <form action={claimRequestAction}>
          <input type="hidden" name="requestId" value={request.id} />
          <button type="submit" className={ui.primaryButton}>Claim this request</button>
        </form>
      )}
      {request.assigned_mentor_id && !isMine && (
        <p className="text-sm text-slate-400">This request is assigned to another mentor.</p>
      )}

      <section className={`${ui.card} space-y-4`}>
        <div>
          <h2 className="text-lg font-semibold text-white">Client submission</h2>
          <p className={ui.hint}>Submitted {formatDate(request.created_at)} · Last changed {formatDate(request.updated_at)}</p>
        </div>
        <div className="space-y-3 text-sm text-slate-300">
          <div><p className={ui.label}>Problem statement</p><p className="whitespace-pre-wrap">{request.raw_problem_description}</p></div>
          {(() => {
            const intake = request.intake && typeof request.intake === "object" ? request.intake as Record<string, unknown> : {};
            const sections: Array<[string, unknown]> = [
              ["Organization", intake.organizationName], ["Industry / domain", intake.industry],
              ["Desired outcome", intake.desiredOutcome], ["Target users", intake.usersAffected],
              ["Success criteria", intake.successCriteria], ["Required technologies", intake.technologies],
              ["Integrations", intake.integrations], ["Constraints and security notes", intake.securityNotes],
            ];
            return <dl className="grid gap-3 sm:grid-cols-2">{sections.map(([label, value]) => value ? (
              <div key={label}><dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt><dd className="mt-1 whitespace-pre-wrap">{String(value)}</dd></div>
            ) : null)}</dl>;
          })()}
          <p><span className="text-slate-500">Deadline:</span> {formatDate(request.deadline)}</p>
          <p><span className="text-slate-500">Budget:</span> {request.budget_note ?? "Not provided"}</p>
        </div>
      </section>

      {requestVersions && requestVersions.length > 0 && (
        <details className={ui.card}>
          <summary className="cursor-pointer text-sm font-semibold text-white">Submission history ({requestVersions.length} recent versions)</summary>
          <ol className="mt-4 space-y-3">
            {requestVersions.map((version) => {
              const snapshot = version.snapshot as { title?: string; raw_problem_description?: string };
              return <li key={version.version} className="border-l border-slate-700 pl-3">
                <p className="text-sm font-medium text-slate-200">Version {version.version}: {snapshot.title ?? "Request"}</p>
                <p className="text-xs text-slate-500">Saved {formatDate(version.created_at)}</p>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-400">{snapshot.raw_problem_description}</p>
              </li>;
            })}
          </ol>
        </details>
      )}

      <section className={`${ui.card} space-y-2`}>
        <h2 className="text-lg font-semibold text-white">Latest structured brief</h2>
        {!latestBrief && <p className="text-sm text-slate-400">No structured brief is saved yet.</p>}
        {latestBrief && <p className="text-xs text-slate-500">Version {latestBrief.version} · {statusLabel(latestBrief.approval_status)} · {latestBrief.source}</p>}
        {latestBrief && !briefSchema.safeParse(latestBrief.content).success && <p className="text-sm text-red-300">The latest brief could not be validated.</p>}
        {latestBrief && briefSchema.safeParse(latestBrief.content).success && (
          <div className="space-y-2 text-sm text-slate-300">
            {(() => {
              const parsed = briefSchema.parse(latestBrief.content);
              return <>
                <p className="whitespace-pre-wrap">{parsed.problemSummary}</p>
                <p><span className="text-slate-500">Domain:</span> {parsed.domain ?? "unknown"}</p>
                <p><span className="text-slate-500">Deadline:</span> {parsed.deadline ?? "none given"}</p>
                <p><span className="text-slate-500">Budget:</span> {parsed.budget ?? "not provided"}</p>
                <p><span className="text-slate-500">Timeline:</span> {parsed.timeline ?? "not provided"}</p>
                <p><span className="text-slate-500">Intended use:</span> {parsed.intendedUse}</p>
                <p><span className="text-slate-500">Required technologies:</span> {parsed.requiredTechnologies.join(", ") || "none stated"}</p>
                <p><span className="text-slate-500">Preferred technologies:</span> {parsed.preferredTechnologies.join(", ") || "none stated"}</p>
                <p><span className="text-slate-500">Keywords:</span> {parsed.keywords.join(", ") || "none"}</p>
                <div className="grid gap-3 pt-2 sm:grid-cols-2">
                  {([
                    ["Target users", parsed.targetUsers],
                    ["Business goals", parsed.businessGoals],
                    ["Functional requirements", parsed.functionalRequirements],
                    ["Non-functional requirements", parsed.nonFunctionalRequirements],
                    ["Constraints", parsed.constraints],
                    ["Integrations", parsed.integrations],
                    ["Success criteria", parsed.successCriteria],
                    ["Acceptance criteria", parsed.acceptanceCriteria],
                    ["Assumptions", parsed.assumptions],
                    ["Missing information", parsed.missingInformation],
                    ["Clarification questions", parsed.clarificationQuestions],
                    ["Risks", parsed.risks],
                  ] as Array<[string, string[]]>).map(([label, items]) => (
                    <Bullets key={label} title={label} items={items} tone="text-slate-400" />
                  ))}
                </div>
              </>;
            })()}
          </div>
        )}
        {!latestBriefApproved && <p className="text-xs text-amber-300">Client approval of the latest brief is required before deterministic matching can run.</p>}
      </section>

      {isMine && open && latestBriefApproved && brief?.success && (
        <form action={runMatchingAction} className={`${ui.card} space-y-2`}>
          <input type="hidden" name="requestId" value={request.id} />
          <h2 className="text-lg font-semibold text-white">Student project matching</h2>
          <p className={ui.subtitle}>Gemini evaluates domain, functionality, and cited project evidence across active student projects. Deterministic scoring ranks candidates and records criteria, gaps, completeness, and critical requirements; Gemini cannot change scores or approve candidates.</p>
          <button type="submit" className={ui.secondaryButton}>
            {matches.length > 0 ? "Re-run matching" : "Find student project matches"}
          </button>
          {matches.length > 0 && <p className={ui.hint}>Re-running recalculates scores and resets match decisions.</p>}
        </form>
      )}

      {isMine && open && (
        <section className={`${ui.card} space-y-4`}>
          <div><h2 className="text-lg font-semibold text-white">Mentor analysis</h2><p className={ui.subtitle}>Gemini assists with analysis; you make every decision.</p></div>
          <div className="flex flex-wrap gap-3">
            <form action={analyzeRequestAction}><input type="hidden" name="requestId" value={request.id} /><button type="submit" className={ui.secondaryButton}>Analyze project with Gemini</button></form>
            <form action={discoverRepositoriesAction}><input type="hidden" name="requestId" value={request.id} /><button type="submit" className={ui.secondaryButton}>Find open-source resources</button></form>
            {matches.length > 0 && <form action={analyzeMatchesAction}><input type="hidden" name="requestId" value={request.id} /><button type="submit" className={ui.secondaryButton}>Explain matches with Gemini</button></form>}
          </div>
          <p className={ui.hint}>Analysis uses the configured GEMINI_API_KEY. Missing configuration or API errors are shown without fabricated results.</p>
        </section>
      )}

      {reviews.filter((review) => review.event_type === "analysis").map((review) => {
        const kind = review.payload.kind;
        if (kind === "request_analysis") {
          const parsedAnalysis = requestAnalysisSchema.safeParse(review.payload.analysis);
          if (!parsedAnalysis.success) {
            return <p key={review.id} role="alert" className={ui.error}>Stored Gemini analysis failed validation and cannot be displayed.</p>;
          }
          const analysis = parsedAnalysis.data;
          return <section key={review.id} className={`${ui.card} space-y-3`}>
            <h2 className="text-lg font-semibold text-white">Gemini project analysis</h2>
            <p className={ui.hint}>Generated {formatDateTime(review.created_at)} · Advisory only</p>
            <p className="text-sm text-slate-300">{String(analysis.problem ?? "")}</p>
            <p className="text-sm text-slate-300"><span className="text-slate-500">Feasibility:</span> {String(analysis.feasibility)} — {String(analysis.feasibilityRationale)}</p>
            <p className="text-sm text-slate-300"><span className="text-slate-500">Complexity:</span> {String(analysis.complexity)}</p>
            <p className="text-sm text-slate-300"><span className="text-slate-500">Intended product:</span> {String(analysis.intendedProduct)}</p>
            {(["targetUsers", "expectedOutcomes", "requiredLanguages", "frameworks", "backendRequirements", "databaseRequirements", "deliverables", "relevantStudentSkills", "risks", "unclearRequirements", "securityConsiderations", "mvpScope", "milestones", "mentorQuestions", "scopeReductions"] as const).map((key) => {
              const items = analysis[key];
              return Array.isArray(items) && items.length ? <Bullets key={key} title={key.replaceAll(/([A-Z])/g, " $1")} items={items.map(String)} tone="text-indigo-300" /> : null;
            })}
            {Array.isArray(analysis.developmentPhases) && <div className="space-y-2">{analysis.developmentPhases.map((phase, index) => {
              const item = phase as { name?: string; outcomes?: string[]; dependencies?: string[] };
              return <article key={index} className="rounded border border-slate-800 p-3 text-sm text-slate-300">
                <p className="font-medium text-white">{item.name}</p>
                <p>Outcomes: {item.outcomes?.join("; ") || "Not specified"}</p>
                <p>Dependencies: {item.dependencies?.join("; ") || "None identified"}</p>
              </article>;
            })}</div>}
            {Array.isArray(analysis.technicalRecommendations) && <div className="space-y-2">{analysis.technicalRecommendations.map((recommendation, index) => {
              const item = recommendation as { area?: string; options?: string[]; rationale?: string };
              return <p key={index} className="text-sm text-slate-300"><span className="text-slate-500">{item.area}:</span> {item.options?.join(", ")} — {item.rationale}</p>;
            })}</div>}
          </section>;
        }
        if (kind === "match_explanations") {
          if (review.payload.briefId !== latestBrief?.id) return null;
          const parsedExplanations = matchExplanationSchema.safeParse({ explanations: review.payload.explanations });
          if (!parsedExplanations.success) {
            return <p key={review.id} role="alert" className={ui.error}>Stored match explanations failed validation and cannot be displayed.</p>;
          }
          const explanations = parsedExplanations.data.explanations;
          return <section key={review.id} className={`${ui.card} space-y-3`}>
            <h2 className="text-lg font-semibold text-white">Gemini match explanations</h2>
            <p className={ui.hint}>AI relevance scores are estimates, not guarantees. Deterministic scores and mentor eligibility rules remain unchanged. Recommendations are advisory only.</p>
            {Array.isArray(explanations) && explanations.map((raw, index) => {
              const explanation = raw as {
                projectId?: string; relevanceScore?: number; mentorGuidance?: string; relevance?: string;
                compatibility?: { languages: string[]; frameworks: string[]; skills: string[]; technologies: string[] };
                requirementComparison?: Array<{ requirement: string; status: string; evidence: string }>;
                strengths?: string[]; gaps?: string[]; risks?: string[]; extensionIdeas?: string[];
              };
              const project = projectById.get(explanation.projectId ?? "");
              const mentorName = project?.owner_id ? profileById.get(project.owner_id) : null;
              const student = project?.owner_id ? studentProfileById.get(project.owner_id) : null;
              const dbMatch = matches.find((match) => match.student_project_id === project?.id);
              const matchDetails = dbMatch?.criterion_scores as { projectTitle?: string } | null;
              return <article key={explanation.projectId ?? index} className="border-t border-slate-800 pt-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="font-medium text-white">{project?.title ?? matchDetails?.projectTitle ?? "Student project"}</h3>
                    <p className="text-xs text-slate-400">{project?.is_demo ? "Sample project" : mentorName ?? "Student profile unavailable"}{student?.major ? ` · ${student.major}` : ""}</p>
                  </div>
                  <p className="text-right text-sm font-semibold text-indigo-300">{explanation.relevanceScore}/100<span className="block text-xs font-normal text-slate-500">AI estimated relevance</span></p>
                </div>
                {project?.summary && <p className="text-sm text-slate-300">{project.summary}</p>}
                {project?.github_url && isWebLink(project.github_url) && <a href={project.github_url} target="_blank" rel="noopener noreferrer" className="text-sm text-indigo-300">Open listed GitHub repository</a>}
                <p className="text-xs text-slate-400">Mentor guidance: {String(explanation.mentorGuidance ?? "potentially_relevant").replaceAll("_", " ")} · AI inference</p>
                <p className="text-sm text-slate-300">{explanation.relevance}</p>
                {explanation.compatibility && <div className="grid gap-2 text-xs text-slate-300 sm:grid-cols-2">
                  {([ ["Languages", explanation.compatibility.languages], ["Frameworks", explanation.compatibility.frameworks], ["Skills", explanation.compatibility.skills], ["Technologies", explanation.compatibility.technologies] ] as Array<[string, string[]]>).map(([label, values]) => <p key={label}><span className="text-slate-500">{label}:</span> {values.join(", ") || "No matching evidence"}</p>)}
                </div>}
                {explanation.requirementComparison?.length ? <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Requirement comparison</p>
                  {explanation.requirementComparison.map((item, itemIndex) => <p key={itemIndex} className="text-xs text-slate-300"><span className="text-slate-400">{item.requirement}</span> · {item.status.replaceAll("_", " ")} · {item.evidence}</p>)}
                </div> : null}
                <Bullets title="Evidence-supported strengths" items={explanation.strengths} tone="text-emerald-300" />
                <Bullets title="Missing or unverified information (not proof of absence)" items={explanation.gaps} tone="text-amber-300" />
                <Bullets title="Risks or limitations" items={explanation.risks} tone="text-amber-300" />
                <Bullets title="Possible extensions" items={explanation.extensionIdeas} tone="text-indigo-300" />
                <p className="text-xs text-slate-500">Project and profile fields come from ProjectBridge. Retrieved repository evidence is supplied to the analysis when available; all relevance assessments are AI inference. Missing GitHub evidence does not stop recommendations.</p>
              </article>;
            })}
          </section>;
        }
        if (kind === "github_resources") {
          const parsedRecommendations = z.array(repositoryRecommendationSchema).safeParse(review.payload.recommendations);
          if (!parsedRecommendations.success) {
            return <p key={review.id} role="alert" className={ui.error}>Stored GitHub recommendations failed validation and cannot be displayed.</p>;
          }
          const recommendations = parsedRecommendations.data;
          return <section key={review.id} className={`${ui.card} space-y-3`}>
            <h2 className="text-lg font-semibold text-white">Open-source resources from GitHub</h2>
            <p className="text-sm text-slate-400">Repositories are real API results. Review licenses, security and fit before reuse; these are resources, not instructions to copy code.</p>
            {recommendations.map((item, index) => {
              return <article key={item.id ?? index} className="border-t border-slate-800 pt-3">
                <a href={item.html_url} target="_blank" rel="noopener noreferrer" className="font-medium text-indigo-300">{item.full_name}</a>
                <p className="text-sm text-slate-300">{item.description ?? "No description"}</p>
                <p className="text-xs text-slate-500">{item.language ?? "Language unavailable"} · {item.stargazers_count} stars · {item.topics.join(", ") || "No topics"}</p>
                <p className="mt-1 text-sm text-slate-300">Why relevant: {item.relevance}</p>
                <p className="text-sm text-slate-300">Possible use: {item.possibleUse}</p>
                <Bullets title="Limitations" items={item.limitations} tone="text-amber-300" />
              </article>;
            })}
          </section>;
        }
        return null;
      })}

      {isMine && open && !["approved", "rejected", "revision_requested"].includes(request.status) && (
        <section className={`${ui.card} space-y-3`}>
          <h2 className="text-lg font-semibold text-white">Request decision</h2>
          <p className={ui.subtitle}>Approve, reject, request a revision, or send feedback. Decisions are recorded and visible to the client.</p>
          <form action={decideRequestAction} className="space-y-3">
            <input type="hidden" name="requestId" value={request.id} />
            <label htmlFor="decision-feedback" className={ui.label}>Feedback (required for rejection, revision, or feedback)</label>
            <textarea id="decision-feedback" name="feedback" maxLength={2000} rows={4} className={ui.input} placeholder="Explain the decision and any next steps." />
            <div className="flex flex-wrap gap-2">
              <button name="decision" value="approved" className={ui.primaryButton}>Approve request</button>
              <button name="decision" value="revision_requested" className={ui.secondaryButton}>Request revision</button>
              <button name="decision" value="rejected" className={ui.dangerButton}>Reject request</button>
              <button name="decision" value="feedback" className={ui.secondaryButton}>Send feedback</button>
            </div>
          </form>
        </section>
      )}

      {isMine && open && ["approved", "rejected", "revision_requested"].includes(request.status) && (
        <details className={ui.card}>
          <summary className="cursor-pointer text-sm font-semibold text-slate-200">Add follow-up feedback</summary>
          <form action={decideRequestAction} className="mt-3 space-y-3">
            <input type="hidden" name="requestId" value={request.id} />
            <input type="hidden" name="decision" value="feedback" />
            <label htmlFor="follow-up-feedback" className={ui.label}>Feedback for the client</label>
            <textarea id="follow-up-feedback" name="feedback" required minLength={10} maxLength={2000} rows={3} className={ui.input} />
            <button type="submit" className={ui.secondaryButton}>Send feedback</button>
          </form>
        </details>
      )}

      {isMine && open && latestBriefApproved && (
        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-bold text-white">Shortlist</h2>
            {matchingCompletedForLatestBrief && matches.length > 0 && (
              <p className={ui.subtitle}>
                {matches.length} candidates passed Gemini relevance and evidence validation. {shortlist.length} have no deterministic blocking gap and are eligible for mentor decision; review AI-identified gaps on each project.
              </p>
            )}
          </div>
          {matchingResultsQueryFailed ? (
            <p className="text-sm text-amber-300">Matching results could not be loaded. Refresh the page or retry matching.</p>
          ) : !searchParams.error && !matchingCompletedForLatestBrief && request.matching_brief_id === latestBrief?.id ? (
            <p className="text-sm text-amber-300">Matching analysis could not be completed or saved. No current recommendations are available; retry matching.</p>
          ) : !matchingCompletedForLatestBrief ? (
            <p className="text-sm text-slate-400">Matching has not been generated for the latest approved brief yet.</p>
          ) : matches.length === 0 ? (
            <p className="text-sm text-slate-400">No relevant student projects found for this request yet.</p>
          ) : shortlist.length === 0 ? (
            <p className="text-sm text-slate-400">Every candidate has a critical gap. Consider returning the request.</p>
          ) : null}
          {shortlist.map((match, index) => renderCard(match, index + 1))}

          {others.length > 0 && (
            <details className="space-y-4">
              <summary className="cursor-pointer text-sm text-indigo-300">Other evaluated projects ({others.length})</summary>
              <div className="mt-4 space-y-4">
                {others.map((match, index) => renderCard(match, shortlist.length + index + 1))}
              </div>
            </details>
          )}
        </section>
      )}
    </div>
  );
}
