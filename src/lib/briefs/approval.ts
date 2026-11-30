export type BriefApprovalRecord = {
  version: number;
  approval_status: string;
  approved_by: string | null;
  approved_at: string | null;
};

export function isLatestBriefApprovedByClient(
  briefs: BriefApprovalRecord[],
  clientId: string,
): boolean {
  const latest = briefs.reduce<BriefApprovalRecord | null>(
    (current, brief) => !current || brief.version > current.version ? brief : current,
    null,
  );
  return Boolean(
    latest
    && latest.approval_status === "approved"
    && latest.approved_by === clientId
    && latest.approved_at,
  );
}

export function requestStatusForLatestBrief(
  requestStatus: string,
  latestBriefApproved: boolean,
  hasAssignedMentor: boolean,
): string {
  if (["brief_approved", "matched"].includes(requestStatus) && !latestBriefApproved) {
    return hasAssignedMentor ? "under_review" : "submitted";
  }
  if (requestStatus === "submitted" && latestBriefApproved) return "brief_approved";
  return requestStatus;
}
