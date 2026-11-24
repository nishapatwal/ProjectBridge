import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { ui } from "@/lib/ui";

export default async function MentorDashboardPage() {
  const { supabase, user, profile } = await requireRole("mentor");

  const { data: requests } = await supabase
    .from("client_requests")
    .select("id, status, assigned_mentor_id")
    .in("status", ["brief_approved", "needs_clarification", "matched"]);

  const all = requests ?? [];
  const waiting = all.filter((r) => !r.assigned_mentor_id).length;
  const mine = all.filter((r) => r.assigned_mentor_id === user.id);
  const returned = mine.filter((r) => r.status === "needs_clarification").length;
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
    { label: "Waiting for a mentor", value: waiting },
    { label: "Assigned to me", value: mine.length },
    { label: "Matches to review", value: pending },
    { label: "Matches approved", value: approved },
    { label: "Returned to clients", value: returned },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={ui.title}>Welcome, {profile.full_name}</h1>
          <p className={ui.subtitle}>Review the shortlisted projects for each client request.</p>
        </div>
        <Link href="/mentor/requests" className={ui.primaryButton}>View requests</Link>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {metrics.map((metric) => (
          <div key={metric.label} className={ui.card}>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{metric.label}</p>
            <p className="mt-2 text-3xl font-bold text-white">{metric.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
