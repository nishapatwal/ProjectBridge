import Link from "next/link";
import { ui } from "@/lib/ui";
import { updateRequestDetailsAction } from "@/app/(dashboard)/client/requests/actions";

export interface RequestEditData {
  id: string;
  title: string;
  raw_problem_description: string;
  deadline: string | null;
  budget_note: string | null;
}

export function RequestEditForm({ request, error }: { request: RequestEditData; error?: string }) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/client/requests" className="text-sm text-indigo-300 hover:text-indigo-200">
          Back to my requests
        </Link>
        <h1 className={`mt-2 ${ui.title}`}>Edit request</h1>
        <p className={ui.subtitle}>
          Change the details you submitted. Your project brief is edited separately.
        </p>
      </div>

      {error && <p role="alert" className={ui.error}>{error}</p>}

      <form action={updateRequestDetailsAction} className={`${ui.card} space-y-4`}>
        <input type="hidden" name="requestId" value={request.id} />
        <div>
          <label htmlFor="edit-title" className={ui.label}>Title</label>
          <input id="edit-title" name="title" required minLength={5} maxLength={150}
            defaultValue={request.title} className={ui.input} />
        </div>
        <div>
          <label htmlFor="edit-problem" className={ui.label}>Problem description</label>
          <textarea id="edit-problem" name="problem" required minLength={20} maxLength={5000} rows={5}
            defaultValue={request.raw_problem_description} className={ui.input} />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="edit-deadline" className={ui.label}>Deadline</label>
            <input id="edit-deadline" name="deadline" type="date"
              defaultValue={request.deadline ?? ""} className={ui.input} />
          </div>
          <div>
            <label htmlFor="edit-budget" className={ui.label}>Budget</label>
            <input id="edit-budget" name="budget" maxLength={200}
              defaultValue={request.budget_note ?? ""} className={ui.input} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button type="submit" className={ui.primaryButton}>Save changes</button>
          <Link href="/client/requests" className={ui.secondaryButton}>Cancel</Link>
        </div>
      </form>

      <p className={ui.hint}>
        To change the technical requirements used for matching,{" "}
        <Link href={`/client/requests/${request.id}/brief`} className="text-indigo-300 hover:text-indigo-200">
          edit the project brief
        </Link>
        .
      </p>
    </div>
  );
}
