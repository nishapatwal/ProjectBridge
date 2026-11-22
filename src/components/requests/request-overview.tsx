import Link from "next/link";
import { ui, formatDate, formatDateTime } from "@/lib/ui";
import { withdrawRequestAction } from "@/app/(dashboard)/client/requests/actions";

export interface RequestOverviewData {
  id: string;
  title: string;
  status: string;
  created_at: string;
  updated_at: string | null;
  deadline: string | null;
  budget_note: string | null;
  raw_problem_description: string;
}

const STEPS = ["Request submitted", "Brief approved", "Matches ready"];

const NEXT_HINTS = [
  "Next: review the project brief below and approve it.",
  "Next: matching projects will appear below once they are found.",
  "Matches are ready. Review them below.",
];

function currentStep(status: string): number {
  if (status === "matched") return 2;
  if (status === "brief_approved") return 1;
  return 0;
}

export function RequestOverview({ request }: { request: RequestOverviewData }) {
  const closed = request.status === "closed";
  const step = currentStep(request.status);

  return (
    <section className={`${ui.card} space-y-5`}>
      {closed ? (
        <p className="text-sm text-slate-300">
          Withdrawn on {formatDate(request.updated_at)}. This request can no longer be changed.
        </p>
      ) : (
        <div className="space-y-2">
          <p className={ui.hint}>Progress of this request</p>
          <ol className="flex flex-wrap gap-2 text-sm">
            {STEPS.map((label, index) => (
              <li
                key={label}
                aria-current={index === step ? "step" : undefined}
                className={`rounded-full border px-3 py-1 ${
                  index <= step
                    ? "border-indigo-500/40 bg-indigo-950/40 text-indigo-200"
                    : "border-slate-800 text-slate-500"
                }`}
              >
                {index + 1}. {label}
              </li>
            ))}
          </ol>
          <p className="text-sm text-slate-400">{NEXT_HINTS[step]}</p>
        </div>
      )}

      <dl className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className={ui.hint}>Submitted on</dt>
          <dd className="text-slate-200">{formatDate(request.created_at)}</dd>
        </div>
        <div>
          <dt className={ui.hint}>Last updated</dt>
          <dd className="text-slate-200">{formatDateTime(request.updated_at)}</dd>
        </div>
        <div>
          <dt className={ui.hint}>Deadline</dt>
          <dd className="text-slate-200">{formatDate(request.deadline)}</dd>
        </div>
        <div>
          <dt className={ui.hint}>Budget</dt>
          <dd className="text-slate-200">{request.budget_note ?? "Not set"}</dd>
        </div>
      </dl>

      {!closed && (
        <div className="space-y-3 border-t border-slate-800 pt-4">
          <Link href={`/client/requests/${request.id}?edit=1`} className={`${ui.secondaryButton} inline-block`}>
            Edit request details
          </Link>

          <details>
            <summary className="cursor-pointer text-sm text-red-300">Withdraw request</summary>
            <form action={withdrawRequestAction} className="mt-4 space-y-3">
              <input type="hidden" name="requestId" value={request.id} />
              <p className="text-sm text-slate-400">
                Withdrawing closes this request. It stays in your list for your records but can no longer be edited.
              </p>
              <button type="submit" className={ui.dangerButton}>Yes, withdraw this request</button>
            </form>
          </details>
        </div>
      )}
    </section>
  );
}