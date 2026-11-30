import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { ui, formatDate, statusLabel } from "@/lib/ui";
import { isLatestBriefApprovedByClient, requestStatusForLatestBrief } from "@/lib/briefs/approval";

export default async function MentorRequestsPage({
  searchParams,
}: {
  searchParams: { notice?: string; q?: string; status?: string };
}) {
  const { supabase, user } = await requireRole("mentor");

  const { data: requests, error } = await supabase
    .from("client_requests")
    .select("id, title, status, assigned_mentor_id, created_by, created_at")
    .order("created_at", { ascending: false });

  const allRequests = requests ?? [];
  const requestIds = allRequests.map((request) => request.id);
  const { data: briefRows } = requestIds.length
    ? await supabase
        .from("project_briefs")
        .select("client_request_id, version, approval_status, approved_by, approved_at")
        .in("client_request_id", requestIds)
        .order("version", { ascending: false })
    : { data: [] };
  const latestBriefByRequest = new Map<string, NonNullable<typeof briefRows>[number]>();
  for (const brief of briefRows ?? []) {
    if (!latestBriefByRequest.has(brief.client_request_id)) {
      latestBriefByRequest.set(brief.client_request_id, brief);
    }
  }
  const displayStatusByRequest = new Map(allRequests.map((request) => [
    request.id,
    requestStatusForLatestBrief(
      request.status,
      isLatestBriefApprovedByClient(
        latestBriefByRequest.has(request.id) ? [latestBriefByRequest.get(request.id)!] : [],
        request.created_by,
      ),
      Boolean(request.assigned_mentor_id),
    ),
  ]));
  const q = searchParams.q?.trim().toLowerCase() ?? "";
  const allowedStatuses = new Set([
    "draft", "submitted", "under_review", "needs_clarification", "revision_requested",
    "brief_approved", "matched", "approved", "rejected", "closed",
  ]);
  const statusFilter = allowedStatuses.has(searchParams.status ?? "") ? searchParams.status : "";
  const visibleRequests = allRequests.filter((request) =>
    (!q || request.title.toLowerCase().includes(q)) && (!statusFilter || displayStatusByRequest.get(request.id) === statusFilter),
  );
  const metrics = [
    { label: "Total requests", value: allRequests.length },
    { label: "Pending review", value: allRequests.filter((request) => request.status === "submitted").length },
    { label: "Under review", value: allRequests.filter((request) => request.status === "under_review").length },
    { label: "Approved", value: allRequests.filter((request) => request.status === "approved").length },
    { label: "Rejected", value: allRequests.filter((request) => request.status === "rejected").length },
    { label: "Revisions requested", value: allRequests.filter((request) => request.status === "revision_requested").length },
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className={ui.title}>Client requests</h1>
        <p className={ui.subtitle}>Requests visible to your mentor role under the current assignment policy.</p>
      </div>

      {searchParams.notice && <p role="status" className={ui.notice}>{searchParams.notice}</p>}
      {error && <p role="alert" className={ui.error}>Could not load requests. Please refresh the page.</p>}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {metrics.map((metric) => (
          <div key={metric.label} className={ui.card}>
            <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">{metric.label}</p>
            <p className="mt-2 text-2xl font-bold text-white">{metric.value}</p>
          </div>
        ))}
      </div>

      <form method="get" className="flex flex-col gap-3 sm:flex-row">
        <label className="sr-only" htmlFor="request-search">Search requests</label>
        <input id="request-search" name="q" defaultValue={searchParams.q} className={ui.input} placeholder="Search request titles" />
        <label className="sr-only" htmlFor="request-status">Filter by status</label>
        <select id="request-status" name="status" defaultValue={statusFilter} className={ui.input}>
          <option value="">All statuses</option>
          {Array.from(allowedStatuses).map((status) => <option key={status} value={status}>{statusLabel(status)}</option>)}
        </select>
        <button type="submit" className={ui.secondaryButton}>Filter</button>
      </form>

      {!error && allRequests.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-400">
          No requests are waiting for review.
        </p>
      )}

      {!error && allRequests.length > 0 && visibleRequests.length === 0 && (
        <p className="rounded-xl border border-dashed border-slate-700 p-10 text-center text-slate-400">
          No requests match these filters.
        </p>
      )}

      <ul className="space-y-3">
        {visibleRequests.map((request) => (
          <li key={request.id}>
            <Link href={`/mentor/requests/${request.id}`} className={`${ui.card} block hover:border-slate-700`}>
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-white">{request.title}</span>
                <span className={ui.badge}>{statusLabel(displayStatusByRequest.get(request.id) ?? request.status)}</span>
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
