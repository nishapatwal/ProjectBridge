import Link from "next/link";
import { requireRole } from "@/lib/auth";

export default async function ClientDashboardPage() {
  const { supabase, user, profile } = await requireRole("client");

  const { data: requests, error } = await supabase
    .from("client_requests")
    .select("id, title, status, created_at")
    .eq("created_by", user.id)
    .order("created_at", { ascending: false });

  const all = requests ?? [];
  const count = (status: string) => all.filter((request) => request.status === status).length;

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 border-b border-slate-800 pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white sm:text-3xl">Welcome, {profile.full_name}</h1>
          <p className="mt-1 text-sm text-slate-400">
            Describe a business problem, approve the brief, and review your deterministic project matches directly.
          </p>
        </div>
        <Link
          href="/client/requests/new"
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500"
        >
          New request
        </Link>
      </div>

      {error && (
        <p role="alert" className="rounded-md border border-red-500/30 bg-red-950/40 p-3 text-sm text-red-300">
          Could not load your requests. Please refresh the page.
        </p>
      )}

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
        {[
          { label: "Total requests", value: all.length },
          { label: "Brief approved", value: count("brief_approved") },
          { label: "Matched", value: count("matched") },
        ].map((metric) => (
          <div key={metric.label} className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{metric.label}</p>
            <p className="mt-2 text-3xl font-bold text-white">{metric.value}</p>
          </div>
        ))}
      </div>

      <section>
        <h2 className="mb-4 text-lg font-semibold text-white">Your requests</h2>
        {all.length === 0 && !error ? (
          <div className="rounded-xl border border-dashed border-slate-700 p-10 text-center">
            <p className="text-slate-300">You have no requests yet.</p>
            <Link href="/client/requests/new" className="mt-3 inline-block text-sm text-indigo-400 hover:text-indigo-300">
              Create your first request
            </Link>
          </div>
        ) : (
          <ul className="space-y-3">
            {all.map((request) => (
              <li key={request.id}>
                <Link
                  href={`/client/requests/${request.id}`}
                  className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 hover:border-slate-700"
                >
                  <span className="font-medium text-white">{request.title}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs uppercase text-slate-300">
                    {request.status.replaceAll("_", " ")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}