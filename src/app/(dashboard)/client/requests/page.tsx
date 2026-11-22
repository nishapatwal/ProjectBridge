import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { ui, formatDate, statusLabel } from "@/lib/ui";

export default async function ClientRequestsPage() {
  const { supabase, user } = await requireRole("client");

  const { data: requests, error } = await supabase
    .from("client_requests")
    .select("id, title, status, created_at, updated_at, deadline")
    .eq("created_by", user.id)
    .order("created_at", { ascending: false });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className={ui.title}>My requests</h1>
        <Link href="/client/requests/new" className={ui.primaryButton}>New request</Link>
      </div>

      {error && <p role="alert" className={ui.error}>Could not load your requests. Please refresh the page.</p>}

      {!error && (!requests || requests.length === 0) && (
        <div className="rounded-xl border border-dashed border-slate-700 p-10 text-center">
          <p className="text-slate-300">You have no requests yet.</p>
          <p className="mt-1 text-sm text-slate-500">Describe a business problem to get a structured brief.</p>
          <Link href="/client/requests/new" className="mt-4 inline-block text-sm text-indigo-400 hover:text-indigo-300">
            Create your first request
          </Link>
        </div>
      )}

      <ul className="space-y-3">
        {(requests ?? []).map((request) => (
          <li key={request.id} className={`${ui.card} flex flex-wrap items-center justify-between gap-3`}>
            <Link href={`/client/requests/${request.id}`} className="min-w-0 flex-1">
              <span className="block font-medium text-white">{request.title}</span>
              <span className="mt-1 block text-xs text-slate-500">
                Submitted {formatDate(request.created_at)} · Last updated {formatDate(request.updated_at)} · Deadline{" "}
                {formatDate(request.deadline)}
              </span>
            </Link>
            <div className="flex items-center gap-4">
              <span className={ui.badge}>{statusLabel(request.status)}</span>
              {request.status !== "closed" && (
                <Link href={`/client/requests/${request.id}?edit=1`}
                  className="text-sm text-indigo-300 hover:text-indigo-200">
                  Edit
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}