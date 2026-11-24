import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { ui, formatDate, statusLabel } from "@/lib/ui";

export default async function MentorRequestsPage({ searchParams }: { searchParams: { notice?: string } }) {
  const { supabase, user } = await requireRole("mentor");

  const { data: requests, error } = await supabase
    .from("client_requests")
    .select("id, title, status, assigned_mentor_id, created_at")
    .in("status", ["brief_approved", "needs_clarification", "matched"])
    .order("created_at", { ascending: false });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <h1 className={ui.title}>Client requests</h1>

      {searchParams.notice && <p role="status" className={ui.notice}>{searchParams.notice}</p>}
      {error && <p role="alert" className={ui.error}>Could not load requests. Please refresh the page.</p>}

      {!error && (!requests || requests.length === 0) && (
        <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-400">
          No requests are waiting for review.
        </p>
      )}

      <ul className="space-y-3">
        {(requests ?? []).map((request) => (
          <li key={request.id}>
            <Link href={`/mentor/requests/${request.id}`} className={`${ui.card} block hover:border-slate-700`}>
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-white">{request.title}</span>
                <span className={ui.badge}>{statusLabel(request.status)}</span>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                {request.assigned_mentor_id === user.id ? "Assigned to you" : "Unassigned"} · Submitted{" "}
                {formatDate(request.created_at)}
              </p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
