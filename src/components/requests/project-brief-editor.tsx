import Link from "next/link";
import { BRIEF_FIELDS, INTENDED_USES, type Brief } from "@/lib/briefs/schema";
import { ui } from "@/lib/ui";
import { saveBriefAction } from "@/app/(dashboard)/client/requests/actions";

const sourceLabels: Record<string, string> = {
  ai: "AI-generated draft",
  demo_fallback: "Fallback draft based on your request",
  manual: "Edited draft",
};

export function ProjectBriefEditor({
  requestId,
  version,
  source,
  brief,
}: {
  requestId: string;
  version: number;
  source: string;
  brief: Brief;
}) {
  return (
    <form action={saveBriefAction} className={`${ui.card} space-y-4`}>
      <input type="hidden" name="requestId" value={requestId} />
      <input type="hidden" name="returnTo" value="brief" />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-white">Project brief · version {version}</h2>
          <p className="mt-1 text-xs text-slate-400">{sourceLabels[source] ?? "Saved draft"}</p>
        </div>
        <Link href={`/client/requests/${requestId}`} className={ui.secondaryButton}>Back to request</Link>
      </div>

      {BRIEF_FIELDS.map((field) => {
        const raw = brief[field.key];
        const value = Array.isArray(raw) ? raw.join("\n") : (raw ?? "");
        return (
          <div key={field.key}>
            <label htmlFor={field.key} className={ui.label}>{field.label}</label>
            {field.kind === "list" || field.kind === "area" ? (
              <textarea id={field.key} name={field.key} defaultValue={value}
                rows={field.kind === "area" ? 4 : 3} className={ui.input} />
            ) : field.kind === "intendedUse" ? (
              <select id={field.key} name={field.key} defaultValue={value} className={ui.input}>
                {INTENDED_USES.map((use) => <option key={use} value={use}>{use}</option>)}
              </select>
            ) : (
              <input id={field.key} name={field.key} type={field.kind === "date" ? "date" : "text"}
                defaultValue={value} className={ui.input} />
            )}
            {field.hint && <p className={ui.hint}>{field.hint}</p>}
          </div>
        );
      })}

      <div className="flex flex-wrap gap-3 pt-2">
        <button type="submit" name="intent" value="save" className={ui.secondaryButton}>Save draft</button>
        <button type="submit" name="intent" value="approve" className={ui.primaryButton}>
          Approve brief and find matches
        </button>
      </div>
      <p className={ui.hint}>Saving creates an unapproved draft. Matching runs only after you explicitly approve the latest brief.</p>
    </form>
  );
}
