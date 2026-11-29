export const ui = {
  card: "rounded-xl border border-slate-800 bg-slate-900/60 p-5",
  title: "text-2xl font-bold text-white",
  subtitle: "text-sm text-slate-400",
  label: "mb-1 block text-sm font-medium text-slate-200",
  hint: "mt-1 text-xs text-slate-500",
  input:
    "w-full rounded-md border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500",
  primaryButton:
    "rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-400",
  secondaryButton: "rounded-md border border-slate-700 px-4 py-2 text-sm text-slate-200 hover:bg-slate-800",
  dangerButton: "rounded-md border border-red-500/40 px-4 py-2 text-sm text-red-300 hover:bg-red-950/40",
  error: "rounded-md border border-red-500/30 bg-red-950/40 p-3 text-sm text-red-300",
  notice: "rounded-md border border-emerald-500/30 bg-emerald-950/30 p-3 text-sm text-emerald-300",
  badge: "rounded bg-slate-800 px-2 py-0.5 text-xs uppercase text-slate-300",
};

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  submitted: "Submitted",
  under_review: "Under review",
  needs_clarification: "Needs clarification",
  revision_requested: "Revision requested",
  brief_approved: "Brief approved",
  matched: "Matches ready",
  approved: "Approved",
  rejected: "Rejected",
  closed: "Withdrawn",
};

export function statusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status.replaceAll("_", " ");
}

// Date-only values (deadlines) are read as UTC so they never shift by a day.
export function formatDate(value: string | null | undefined): string {
  if (!value) return "Not set";
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(dateOnly ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(date.getTime())) return "Not set";
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(dateOnly ? { timeZone: "UTC" } : {}),
  });
}
export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "Not set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not set";
  return date.toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
