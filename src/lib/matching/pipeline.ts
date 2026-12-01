import type { CandidateProject, MatchClass } from "./engine";

export function selectEligibleStudentProjects<T extends {
  is_demo: boolean;
  archived_at: string | null;
}>(projects: T[]): T[] {
  return projects.filter((project) => !project.is_demo && project.archived_at === null);
}

export function canDecideMatch({
  matchBriefId,
  latestBriefId,
  latestBriefApproved,
  aiAssessmentRelevant,
  decision,
  classification,
  project,
}: {
  matchBriefId: string | null;
  latestBriefId: string;
  latestBriefApproved: boolean;
  aiAssessmentRelevant: boolean;
  decision: "approved" | "rejected";
  classification: MatchClass;
  project: Pick<CandidateProject, "title" | "summary" | "domain" | "capabilities"> & {
    is_demo: boolean;
    archived_at: string | null;
  };
}): boolean {
  return matchBriefId === latestBriefId
    && latestBriefApproved
    // A mentor decision requires a valid, grounded Gemini relevance assessment. Missing,
    // false, invalid, or stale assessments must not bypass the approval rules.
    && aiAssessmentRelevant
    && selectEligibleStudentProjects([project]).length === 1
    && !(decision === "approved" && classification === "critical_gap");
}

export function splitMentorShortlist<T extends { classification: string }>(rankedMatches: T[], limit = 3) {
  const eligible = rankedMatches.filter((match) => match.classification !== "critical_gap");
  const relevantMatches = rankedMatches;
  const shortlist = eligible.slice(0, limit);
  const shortlisted = new Set(shortlist);
  return {
    shortlist,
    others: relevantMatches.filter((match) => !shortlisted.has(match)),
  };
}
