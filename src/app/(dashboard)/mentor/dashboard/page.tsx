import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { formatDate, statusLabel, ui } from "@/lib/ui";

export default async function MentorDashboardPage() {
  const { supabase, user, profile } = await requireRole("mentor");

  const { data: requests } = await supabase
    .from("client_requests")
    .select("id, status, assigned_mentor_id")
    .order("created_at", { ascending: false });

  const all = requests ?? [];
  const waiting = all.filter((r) => r.status === "submitted" && !r.assigned_mentor_id).length;
  const mine = all.filter((r) => r.assigned_mentor_id === user.id);
  const returned = mine.filter((r) => ["needs_clarification", "revision_requested"].includes(r.status)).length;
  const myIds = mine.map((r) => r.id);

  const countMatches = async (status: string) => {
    if (myIds.length === 0) return 0;
    const { count } = await supabase
      .from("match_results")
      .select("id", { count: "exact", head: true })
      .in("client_request_id", myIds)
      .eq("mentor_status", status);
    return count ?? 0;
  };
  const [pending, approved] = await Promise.all([countMatches("pending"), countMatches("approved")]);

  const metrics = [
    { label: "Total requests", value: all.length },
    { label: "Waiting for a mentor", value: waiting },
    { label: "Assigned to me", value: mine.length },
    { label: "Under review", value: mine.filter((r) => r.status === "under_review").length },
    { label: "Approved requests", value: all.filter((r) => r.status === "approved").length },
    { label: "Rejected requests", value: all.filter((r) => r.status === "rejected").length },
    { label: "Revisions requested", value: returned },
    { label: "Matches to review", value: pending },
    { label: "Matches approved", value: approved },
  ];

  const { data: recentRequests } = await supabase
    .from("client_requests")
    .select("id, title, status, created_at, assigned_mentor_id")
    .order("created_at", { ascending: false })
    .limit(5);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={ui.title}>Welcome, {profile.full_name}</h1>
          <p className={ui.subtitle}>Review the shortlisted projects for each client request.</p>
        </div>
        <Link href="/mentor/requests" className={ui.primaryButton}>View requests</Link>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {metrics.map((metric) => (
          <div key={metric.label} className={ui.card}>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{metric.label}</p>
            <p className="mt-2 text-3xl font-bold text-white">{metric.value}</p>
          </div>
        ))}
      </div>

      <section className={`${ui.card} space-y-3`}>
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold text-white">Recent requests</h2>
          <Link href="/mentor/requests" className="text-sm text-indigo-300 hover:text-indigo-200">Open review queue</Link>
        </div>
        {!recentRequests?.length ? (
          <p className="text-sm text-slate-400">No client requests are available for mentor review yet.</p>
        ) : (
          <ul className="divide-y divide-slate-800">
            {recentRequests.map((request) => (
              <li key={request.id}>
                <Link href={`/mentor/requests/${request.id}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                  <span className="font-medium text-white">{request.title}</span>
                  <span className="text-xs text-slate-400">{statusLabel(request.status)} · {formatDate(request.created_at)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
