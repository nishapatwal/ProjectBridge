import Link from "next/link";
import { requireRole } from "@/lib/auth";

export default async function ClientRequestsPage() {
  const { supabase, user } = await requireRole("client");

  const { data: requests, error } = await supabase
    .from("client_requests")
    .select("id, title, status, created_at")
    .eq("created_by", user.id)
    .order("created_at", { ascending: false });

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-white">My requests</h1>
        <Link href="/client/requests/new"
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500">
          New request
        </Link>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-red-500/30 bg-red-950/40 p-3 text-sm text-red-300">
          Could not load your requests. Please refresh the page.
        </p>
      )}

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
          <li key={request.id}>
            <Link href={`/client/requests/${request.id}`}
              className="block rounded-xl border border-slate-800 bg-slate-900/60 p-4 hover:border-slate-700">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-white">{request.title}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs uppercase text-slate-300">
                  {request.status.replaceAll("_", " ")}
                </span>
              </div>
              <p className="mt-1 text-xs text-slate-500">{new Date(request.created_at).toLocaleDateString()}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}