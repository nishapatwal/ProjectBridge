export type ClientVisibleMatch = {
  id: string;
  brief_id: string | null;
  student_project_id: string;
  mentor_status: string;
  score: number | string;
  classification: string;
};

export type ClientMatchingState =
  | "brief_unavailable"
  | "brief_missing"
  | "brief_invalid"
  | "approval_required"
  | "matching_unavailable"
  | "matching_not_generated"
  | "no_relevant_matches"
  | "review_pending"
  | "no_client_visible_matches"
  | "matches_ready";

export type MatchReviewProgress = "unknown" | "not_started" | "pending" | "complete";

export function clientRequestProgressStep(
  requestStatus: string,
  reviewProgress: MatchReviewProgress,
): number {
  if (["approved", "rejected", "revision_requested"].includes(requestStatus)) return 2;
  if (reviewProgress === "pending") return 1;
  if (reviewProgress === "complete") return 2;
  if (requestStatus === "under_review") return 1;
  return 0;
}

export function selectCurrentClientVisibleMatches<T extends ClientVisibleMatch>(
  rows: T[],
  latestBriefId: string,
  eligibleProjectIds: ReadonlySet<string>,
) {
  const visibleRows = rows.filter(
    (row) => row.brief_id === latestBriefId
      && row.mentor_status === "approved"
      && eligibleProjectIds.has(row.student_project_id),
  );

  return {
    visibleRows,
    displayedMatches: visibleRows,
  };
}

export function deriveClientMatchingState({
  briefQueryFailed,
  hasBrief,
  briefValid,
  briefApproved,
  resultsQueryFailed,
  visibleMatchCount,
  displayedMatchCount,
  eligibleLatestResultCount,
  totalLatestResultCount,
  pendingReviewCount,
  matchingGenerated,
  matchingAttemptFailed,
}: {
  briefQueryFailed: boolean;
  hasBrief: boolean;
  briefValid: boolean;
  briefApproved: boolean;
  resultsQueryFailed: boolean;
  visibleMatchCount: number;
  displayedMatchCount: number;
  eligibleLatestResultCount: number;
  totalLatestResultCount: number | null;
  pendingReviewCount: number | null;
  matchingGenerated: boolean;
  matchingAttemptFailed: boolean;
}): { state: ClientMatchingState; reviewProgress: MatchReviewProgress } {
  if (briefQueryFailed) return { state: "brief_unavailable", reviewProgress: "unknown" };
  if (!hasBrief) return { state: "brief_missing", reviewProgress: "not_started" };
  if (!briefValid) return { state: "brief_invalid", reviewProgress: "not_started" };
  if (!briefApproved) return { state: "approval_required", reviewProgress: "not_started" };
  if (matchingAttemptFailed) return { state: "matching_unavailable", reviewProgress: "unknown" };
  if (resultsQueryFailed || totalLatestResultCount === null || pendingReviewCount === null) {
    return { state: "matching_unavailable", reviewProgress: "unknown" };
  }
  if (!matchingGenerated) return { state: "matching_not_generated", reviewProgress: "not_started" };
  if (eligibleLatestResultCount === 0) return { state: "no_relevant_matches", reviewProgress: "not_started" };

  const reviewProgress: MatchReviewProgress = pendingReviewCount > 0
    ? "pending"
    : eligibleLatestResultCount > 0 ? "complete" : "not_started";

  if (displayedMatchCount > 0) return { state: "matches_ready", reviewProgress };
  if (pendingReviewCount > 0) return { state: "review_pending", reviewProgress };
  if (visibleMatchCount > 0 || totalLatestResultCount > 0) {
    return { state: "no_client_visible_matches", reviewProgress };
  }
  return { state: "no_client_visible_matches", reviewProgress };
}

export function clientMatchBadgeLabel(requestStatus: string, state: ClientMatchingState): string {
  const stateLabels: Partial<Record<ClientMatchingState, string>> = {
    brief_unavailable: "Brief unavailable",
    brief_missing: "Brief missing",
    brief_invalid: "Brief needs correction",
    approval_required: "Brief approval required",
    matching_unavailable: "Matching unavailable",
    matching_not_generated: "Matching not generated",
    no_relevant_matches: "No relevant matches found",
    review_pending: "Awaiting mentor review",
    no_client_visible_matches: "No approved matches available",
    matches_ready: "Matches ready",
  };
  return stateLabels[state] ?? requestStatus.replaceAll("_", " ");
}

export function clientMatchingEmptyMessage(state: ClientMatchingState): string {
  const messages: Record<ClientMatchingState, string> = {
    brief_unavailable: "The latest brief status could not be verified. Reload the request before reviewing matches.",
    brief_missing: "No project brief is available for this request yet.",
    brief_invalid: "The latest brief needs correction before matching can be reviewed.",
    approval_required: "Approve the latest valid brief before matching can be generated.",
    matching_unavailable: "Matching analysis could not be completed or validated. No current matches are available; ask your mentor to retry matching later.",
    matching_not_generated: "Matching has not been generated for the latest approved brief yet.",
    no_relevant_matches: "Matching completed for the latest approved brief, but Gemini did not validate enough relevant, evidence-backed active student projects to recommend.",
    review_pending: "Matching results for the latest approved brief are awaiting mentor review. Approved matches will appear here after review.",
    no_client_visible_matches: "There are no mentor-approved matches available to display for the latest brief.",
    matches_ready: "Mentor-approved evaluated matches are available.",
  };
  return messages[state];
}
