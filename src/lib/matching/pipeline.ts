export function selectEligibleStudentProjects<T extends {
  is_demo: boolean;
  archived_at: string | null;
}>(projects: T[]): T[] {
  return projects.filter((project) => !project.is_demo && project.archived_at === null);
}

export function splitMentorShortlist<T extends { classification: string }>(rankedMatches: T[], limit = 3) {
  const eligible = rankedMatches.filter((match) => match.classification !== "critical_gap");
  const shortlist = eligible.slice(0, limit);
  const shortlisted = new Set(shortlist);
  return {
    shortlist,
    others: rankedMatches.filter((match) => !shortlisted.has(match)),
  };
}
