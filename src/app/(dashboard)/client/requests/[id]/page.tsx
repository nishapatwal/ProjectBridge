import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { BRIEF_FIELDS, briefSchema, INTENDED_USES } from "@/lib/briefs/schema";
import { saveBriefAction } from "../actions";

const inputClass =
  "w-full rounded-md border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500";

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

function BulletList({ title, items, tone }: { title: string; items: string[]; tone: string }) {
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
  searchParams: { error?: string; notice?: string };
}) {
  const { supabase, user } = await requireRole("client");
  if (!z.string().uuid().safeParse(params.id).success) notFound();

  const { data: request } = await supabase
    .from("client_requests")
    .select("id, title, status, created_by")
    .eq("id", params.id)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!request) notFound();

  const { data: versions } = await supabase
    .from("project_briefs")
    .select("version, content, source, approval_status, created_at")
    .eq("client_request_id", request.id)
    .order("version", { ascending: false });

  const latest = versions?.[0];
  const parsedBrief = latest ? briefSchema.safeParse(latest.content) : null;

  const { data: matchRows } = await supabase
    .from("match_results")
    .select("*")
    .eq("client_request_id", request.id);

  const matches = [...(matchRows ?? [])].sort((a, b) => {
    const aCritical = a.classification === "critical_gap" ? 1 : 0;
    const bCritical = b.classification === "critical_gap" ? 1 : 0;
    if (aCritical !== bCritical) return aCritical - bCritical;
    return Number(b.score) - Number(a.score);
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs uppercase text-slate-300">
          {request.status.replaceAll("_", " ")}
        </span>
        <h1 className="mt-2 text-2xl font-bold text-white">{request.title}</h1>
      </div>

      {searchParams.error && (
        <p role="alert" className="rounded-md border border-red-500/30 bg-red-950/40 p-3 text-sm text-red-300">
          {searchParams.error}
        </p>
      )}
      {searchParams.notice && (
        <p role="status" className="rounded-md border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-300">
          {searchParams.notice}
        </p>
      )}

      {latest?.approval_status === "approved" && (
        <p className="rounded-md border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-300">
          Version {latest.version} is approved and used for deterministic matching.
        </p>
      )}

      {parsedBrief?.success ? (
        <form action={saveBriefAction} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
          <input type="hidden" name="requestId" value={request.id} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-white">Project brief (version {latest?.version})</h2>
            {latest && SOURCE_LABELS[latest.source] && (
              <span
                title={SOURCE_LABELS[latest.source].title}
                className={`rounded px-2 py-0.5 text-xs ${SOURCE_LABELS[latest.source].style}`}
              >
                {SOURCE_LABELS[latest.source].label}
              </span>
            )}
          </div>

          {BRIEF_FIELDS.map((field) => {
            const raw = parsedBrief.data[field.key];
            const value = Array.isArray(raw) ? raw.join("\n") : (raw ?? "");
            return (
              <div key={field.key}>
                <label htmlFor={field.key} className="mb-1 block text-sm font-medium text-slate-200">
                  {field.label}
                </label>
                {field.kind === "list" || field.kind === "area" ? (
                  <textarea id={field.key} name={field.key} defaultValue={value}
                    rows={field.kind === "area" ? 4 : 3} className={inputClass} />
                ) : field.kind === "intendedUse" ? (
                  <select id={field.key} name={field.key} defaultValue={value} className={inputClass}>
                    {INTENDED_USES.map((use) => (
                      <option key={use} value={use}>{use}</option>
                    ))}
                  </select>
                ) : (
                  <input id={field.key} name={field.key} type={field.kind === "date" ? "date" : "text"}
                    defaultValue={value} className={inputClass} />
                )}
                {field.hint && <p className="mt-1 text-xs text-slate-500">{field.hint}</p>}
              </div>
            );
          })}

          <div className="flex flex-wrap gap-3 pt-2">
            <button type="submit" name="intent" value="save"
              className="rounded-md border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800">
              Save draft
            </button>
            <button type="submit" name="intent" value="approve"
              className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
              Approve this version & run matching
            </button>
          </div>
        </form>
      ) : (
        <p className="text-sm text-slate-400">
          No valid brief is available for this request yet. Please reload the page.
        </p>
      )}

      {matches.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-xl font-bold text-white">Ranked Project Recommendations</h2>
              <p className="text-xs text-slate-400">
                Directly calculated by the deterministic matching engine from your approved brief.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-400 bg-slate-900 border border-slate-800 px-2.5 py-1 rounded">
              {matches.length} candidate{matches.length === 1 ? "" : "s"} evaluated
            </span>
          </div>

          <div className="space-y-4">
            {matches.map((match, index) => {
              const details = match.criterion_scores as {
                projectTitle?: string;
                criteria?: StoredCriterion[];
                nextSteps?: string[];
              };
              const badge = CLASS_STYLES[match.classification] ?? CLASS_STYLES.weak;

              return (
                <article key={match.id} className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono text-slate-500 uppercase tracking-wider">Rank #{index + 1}</p>
                      <h3 className="text-lg font-semibold text-white">{details.projectTitle ?? "Student project"}</h3>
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

                  <BulletList title="Critical requirement not met" items={match.critical_flags} tone="text-red-400" />

                  <div className="space-y-2">
                    <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                      Five-Factor Score Breakdown
                    </p>
                    {(details.criteria ?? []).map((criterion) => (
                      <div key={criterion.key} className="rounded-md bg-slate-950/60 p-3 border border-slate-800/80">
                        <div className="flex justify-between text-sm">
                          <span className="text-slate-200">
                            {CRITERION_LABELS[criterion.key] ?? criterion.key}{" "}
                            <span className="text-xs text-slate-500">(weight {criterion.weight}%)</span>
                          </span>
                          <span className="font-mono text-slate-300">
                            {criterion.score}/100{criterion.known ? "" : " · unknown"}
                          </span>
                        </div>
                        <div className="mt-1.5 h-1.5 overflow-hidden rounded bg-slate-800">
                          <div className="h-full bg-indigo-500 transition-all" style={{ width: `${criterion.score}%` }} />
                        </div>
                        <ul className="mt-2 list-disc pl-5 text-xs text-slate-400 space-y-0.5">
                          {criterion.evidence.map((item, i) => (
                            <li key={`e${i}`}>{item}</li>
                          ))}
                          {criterion.missing.map((item, i) => (
                            <li key={`m${i}`} className="text-amber-400">
                              {item}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>

                  <BulletList title="Strengths & Readiness Evidence" items={match.strengths} tone="text-emerald-400" />
                  <BulletList title="Identified Gaps" items={match.gaps} tone="text-amber-400" />
                  <BulletList title="Unknown Data" items={match.unknowns} tone="text-slate-400" />
                  <BulletList title="Recommended Direct Next Steps" items={details.nextSteps ?? []} tone="text-indigo-400" />

                  <p className="text-xs text-slate-500 border-t border-slate-800/80 pt-3">
                    Scoring version {match.scoring_version}. All scores calculated from deterministic matching rules, not opaque AI models.
                  </p>
                </article>
              );
            })}
          </div>
        </section>
      )}

      {versions && versions.length > 0 && (
        <section>
          <h2 className="mb-2 text-lg font-semibold text-white">Version history</h2>
          <ul className="space-y-1 text-sm text-slate-400">
            {versions.map((version) => (
              <li key={version.version}>
                Version {version.version}: {version.approval_status}, source {version.source.replaceAll("_", " ")},{" "}
                {new Date(version.created_at).toLocaleString()}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}