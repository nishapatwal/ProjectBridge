import Link from "next/link";
import { ui, formatDate, formatDateTime } from "@/lib/ui";
import { clientRequestProgressStep, type MatchReviewProgress } from "@/lib/matching/client-results";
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

const STEPS = ["Request submitted", "Mentor review", "Decision"];

const NEXT_HINTS = [
  "Your request is in the review queue.",
  "A mentor is reviewing your request.",
  "Review the mentor's decision and feedback below.",
];

export function RequestOverview({
  request,
  matchingReviewProgress,
}: {
  request: RequestOverviewData;
  matchingReviewProgress: MatchReviewProgress;
}) {
  const closed = request.status === "closed";
  const step = clientRequestProgressStep(request.status, matchingReviewProgress);
  const progressHint = ["approved", "rejected", "revision_requested"].includes(request.status)
    ? NEXT_HINTS[2]
    : matchingReviewProgress === "pending"
    ? "A mentor is reviewing generated project matches."
    : matchingReviewProgress === "complete"
      ? "Mentor review of generated matches is complete. Any approved matches appear below."
      : NEXT_HINTS[step];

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
          <p className="text-sm text-slate-400">{progressHint}</p>
        </div>
      )}

      {request.status === "revision_requested" && (
        <p className="rounded-md border border-amber-500/30 bg-amber-950/30 p-3 text-sm text-amber-200">
          Your mentor requested changes. Review the feedback below, edit your request, and save it to return it to the review queue.
        </p>
      )}
      {request.status === "rejected" && (
        <p className="rounded-md border border-red-500/30 bg-red-950/30 p-3 text-sm text-red-200">
          Your mentor did not approve this request. Review the feedback below for the recorded reason.
        </p>
      )}
      {request.status === "approved" && (
        <p className="rounded-md border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-200">
          Your request has been approved by a mentor.
        </p>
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
          <Link href={`/client/requests/${request.id}/brief`} className={`${ui.secondaryButton} inline-block`}>
            Edit project brief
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
