import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema } from "@/lib/briefs/schema";
import { ui, statusLabel } from "@/lib/ui";
import {
  claimRequestAction,
  decideMatchAction,
  returnForClarificationAction,
  runMatchingAction,
} from "../actions";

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
  summary: string;
  technologies: string[] | null;
  maturity: string;
  github_url: string | null;
  demo_url: string | null;
  is_demo: boolean;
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
    .select("id, title, status, assigned_mentor_id, mentor_note")
    .eq("id", params.id)
    .maybeSingle();
  if (!request) notFound();

  const isMine = request.assigned_mentor_id === user.id;
  const open = request.status !== "closed";

  const { data: briefRow } = await supabase
    .from("project_briefs")
    .select("version, content")
    .eq("client_request_id", request.id)
    .eq("approval_status", "approved")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  const brief = briefRow ? briefSchema.safeParse(briefRow.content) : null;

  const { data: matchRows } = await supabase.from("match_results").select("*").eq("client_request_id", request.id);

  const matches = [...(matchRows ?? [])].sort((a, b) => {
    const aCritical = a.classification === "critical_gap" ? 1 : 0;
    const bCritical = b.classification === "critical_gap" ? 1 : 0;
    if (aCritical !== bCritical) return aCritical - bCritical;
    return Number(b.score) - Number(a.score);
  });

  const projectIds = matches.map((match) => match.student_project_id);
  const { data: projectRows } = projectIds.length
    ? await supabase
        .from("student_projects")
        .select("id, summary, technologies, maturity, github_url, demo_url, is_demo")
        .in("id", projectIds)
    : { data: [] };
  const projectById = new Map<string, ProjectInfo>(
    (projectRows ?? []).map((row): [string, ProjectInfo] => [row.id, row]),
  );

  const shortlist = matches.filter((match) => match.classification !== "critical_gap").slice(0, 3);
  const shortlistIds = new Set(shortlist.map((match) => match.id));
  const others = matches.filter((match) => !shortlistIds.has(match.id));

  const renderCard = (match: (typeof matches)[number], rank: number) => {
    const details = (match.criterion_scores ?? {}) as {
      projectTitle?: string;
      criteria?: StoredCriterion[];
      nextSteps?: string[];
    };
    const badge = CLASS_STYLES[match.classification] ?? CLASS_STYLES.weak;
    const project = projectById.get(match.student_project_id);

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
            <p className="text-slate-300">{project.summary}</p>
            <div className="flex flex-wrap gap-1.5">
              {(project.technologies ?? []).map((tech) => (
                <span key={tech} className="rounded border border-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {tech}
                </span>
              ))}
            </div>
            <p className="text-xs text-slate-500">Self-reported stage: {project.maturity.replace("_", " ")}</p>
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
        <Bullets title="Recommended next steps" items={details.nextSteps} tone="text-indigo-400" />

        <p className="border-t border-slate-800/80 pt-3 text-xs text-slate-500">
          Scoring version {match.scoring_version}. Scores come from fixed rules, not from AI.
        </p>

        {match.mentor_status !== "pending" ? (
          <p className="text-sm text-slate-300">Your decision: {match.mentor_status}</p>
        ) : isMine && open && match.classification !== "critical_gap" ? (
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
        <span className={ui.badge}>{statusLabel(request.status)}</span>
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

      <section className={`${ui.card} space-y-2`}>
        <h2 className="text-lg font-semibold text-white">Approved brief</h2>
        {!brief && <p className="text-sm text-slate-400">The client has not approved a brief yet.</p>}
        {brief && !brief.success && <p className="text-sm text-red-300">The approved brief could not be read.</p>}
        {brief?.success && (
          <div className="space-y-2 text-sm text-slate-300">
            <p className="whitespace-pre-wrap">{brief.data.problemSummary}</p>
            <p><span className="text-slate-500">Domain:</span> {brief.data.domain ?? "unknown"}</p>
            <p><span className="text-slate-500">Deadline:</span> {brief.data.deadline ?? "none given"}</p>
            <p><span className="text-slate-500">Intended use:</span> {brief.data.intendedUse}</p>
            <p><span className="text-slate-500">Required technologies:</span>{" "}
              {brief.data.requiredTechnologies.join(", ") || "none stated"}</p>
            <p><span className="text-slate-500">Keywords:</span> {brief.data.keywords.join(", ") || "none"}</p>
          </div>
        )}
      </section>

      {isMine && open && (
        <div className="space-y-4">
          {brief?.success && (
            <form action={runMatchingAction}>
              <input type="hidden" name="requestId" value={request.id} />
              <button type="submit" className={ui.secondaryButton}>
                {matches.length > 0 ? "Re-run matching" : "Run matching"}
              </button>
              <p className={ui.hint}>Re-running includes newly added student projects and resets your decisions.</p>
            </form>
          )}

          <details className={ui.card}>
            <summary className="cursor-pointer text-sm text-amber-300">Return to client for clarification</summary>
            <form action={returnForClarificationAction} className="mt-4 space-y-3">
              <input type="hidden" name="requestId" value={request.id} />
              <label htmlFor="note" className={ui.label}>What should the client clarify?</label>
              <textarea id="note" name="note" required minLength={10} maxLength={1000} rows={3} className={ui.input} />
              <button type="submit" className={ui.primaryButton}>Return request</button>
            </form>
          </details>
        </div>
      )}

      {request.status === "needs_clarification" && request.mentor_note && (
        <p className="whitespace-pre-wrap rounded-md border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-200">
          Waiting for the client. Your note: {request.mentor_note}
        </p>
      )}

      {matches.length > 0 && (
        <section className="space-y-4">
          <div>
            <h2 className="text-xl font-bold text-white">Shortlist</h2>
            <p className={ui.subtitle}>
              Top {shortlist.length} of {matches.length} evaluated projects with no critical gap. You can approve one or more.
            </p>
          </div>
          {shortlist.length === 0 && (
            <p className="text-sm text-slate-400">Every candidate has a critical gap. Consider returning the request.</p>
          )}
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
