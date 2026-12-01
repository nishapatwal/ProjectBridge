import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  WEIGHTS,
  UNKNOWN_SCORE,
  briefInputFromBrief,
  rankMatches,
  scoreProject,
  assessProjectRelevance,
  type BriefInput,
  type CandidateProject,
} from "../src/lib/matching/engine";
import { canDecideMatch, selectEligibleStudentProjects, splitMentorShortlist } from "../src/lib/matching/pipeline";
import {
  clientMatchBadgeLabel,
  clientMatchingEmptyMessage,
  clientRequestProgressStep,
  deriveClientMatchingState,
  selectCurrentClientVisibleMatches,
} from "../src/lib/matching/client-results";

const brief: BriefInput = {
  domain: "Cybersecurity",
  keywords: ["phishing", "employee training"],
  requiredTechnologies: ["TypeScript", "PostgreSQL"],
  preferredTechnologies: ["Docker"],
  deadline: "2026-12-15",
  intendedUse: "pilot",
};

function candidate(overrides: Partial<CandidateProject> = {}): CandidateProject {
  return {
    id: "a",
    title: "Trainer",
    summary: "Phishing simulation and employee training.",
    domain: "Cybersecurity",
    technologies: ["TypeScript", "PostgreSQL", "Docker"],
    capabilities: ["phishing simulation", "employee training"],
    maturity: "tested",
    availability: "available",
    availableFrom: null,
    completedDeliveries: 2,
    deliveryEvidence: true,
    ...overrides,
  };
}

test("weights add up to 100", () => {
  assert.equal(Object.values(WEIGHTS).reduce((a, b) => a + b, 0), 100);
});

test("identical input gives identical output", () => {
  const list = [candidate(), candidate({ id: "b", title: "Other" })];
  assert.deepEqual(rankMatches(brief, list), rankMatches(brief, list));
});

test("a strong, fully known project is classified strong", () => {
  assert.equal(scoreProject(brief, candidate()).classification, "strong");
});

test("an unavailable team is a critical gap and ranks last", () => {
  const ranked = rankMatches(brief, [
    candidate({ id: "x", title: "Unavailable", availability: "unavailable" }),
    candidate({ id: "y", title: "Available", maturity: "prototype" }),
  ]);
  assert.equal(ranked[0].projectId, "y");
  assert.equal(ranked[1].classification, "critical_gap");
});

test("availability after the deadline is a critical gap", () => {
  const r = scoreProject(brief, candidate({ availableFrom: "2027-03-01" }));
  assert.equal(r.classification, "critical_gap");
});

test("unknown delivery history is flagged and not rewarded", () => {
  const known = scoreProject(brief, candidate({ completedDeliveries: 1 }));
  const unknown = scoreProject(brief, candidate({ completedDeliveries: null }));
  const delivery = unknown.criteria.find((c) => c.key === "delivery")!;
  assert.equal(delivery.score, UNKNOWN_SCORE);
  assert.equal(delivery.known, false);
  assert.ok(unknown.score < known.score);
  assert.ok(unknown.completeness < 1);
});

test("missing required technologies are listed as gaps", () => {
  const r = scoreProject(brief, candidate({ technologies: ["TypeScript"] }));
  assert.ok(r.gaps.some((g) => g.includes("postgresql")));
});

test("candidate selection excludes samples and archived projects but keeps active student submissions", () => {
  const githubTodo = {
    id: "todo",
    title: "To-Do List",
    summary: "A task list app with due dates and completion tracking.",
    domain: "Productivity",
    technologies: ["TypeScript", "React"],
    capabilities: ["task management", "due dates", "completion tracking"],
    maturity: "prototype" as const,
    availability: "available" as const,
    availableFrom: null,
    completedDeliveries: null,
    deliveryEvidence: false,
    is_demo: false,
    archived_at: null,
  };
  const eligible = selectEligibleStudentProjects([
    githubTodo,
    { ...githubTodo, id: "sample", title: "SafeClick Awareness Trainer", is_demo: true },
    { ...githubTodo, id: "archived", archived_at: "2026-11-20T00:00:00Z" },
  ]);

  assert.deepEqual(eligible.map((project) => project.id), ["todo"]);
  const ranked = rankMatches({
    domain: "Productivity",
    keywords: ["task management", "due dates"],
    requiredTechnologies: ["TypeScript"],
    preferredTechnologies: [],
    deadline: null,
    intendedUse: "experiment",
  }, eligible);
  assert.equal(ranked[0].projectId, "todo");
  assert.ok(ranked[0].score > 0);
});

test("mentor shortlist uses ranked non-critical matches and retains all other evaluated projects", () => {
  const ranked = rankMatches(brief, [
    candidate({ id: "first", title: "A first match" }),
    candidate({ id: "second", title: "B second match" }),
    candidate({ id: "third", title: "C third match" }),
    candidate({ id: "fourth", title: "D fourth match" }),
    candidate({ id: "critical", title: "Z critical match", availability: "unavailable" }),
  ]);
  const { shortlist, others } = splitMentorShortlist(ranked);

  assert.equal(shortlist.length, 3);
  assert.ok(shortlist.every((match) => match.classification !== "critical_gap"));
  assert.equal(others.length, 2);
  assert.ok(others.some((match) => match.projectId === "fourth"));
  assert.ok(others.some((match) => match.projectId === "critical"));
});

const expenseBrief: BriefInput = {
  domain: "Finance and expense management",
  keywords: ["expense records", "transactions", "budgets", "reimbursements"],
  requiredTechnologies: ["HTML", "CSS", "JavaScript"],
  preferredTechnologies: [],
  deadline: null,
  intendedUse: "pilot",
};

const todoBrief: BriefInput = {
  domain: "Productivity",
  keywords: ["task management", "task scheduling", "task completion"],
  requiredTechnologies: ["HTML", "CSS", "JavaScript"],
  preferredTechnologies: [],
  deadline: null,
  intendedUse: "pilot",
};

function relevanceCandidate(overrides: Partial<CandidateProject> = {}): CandidateProject {
  return candidate({
    id: "task-app",
    title: "To-do List",
    summary: "A task manager for creating, scheduling, and completing tasks.",
    domain: "Productivity",
    capabilities: ["task creation", "task scheduling", "completion tracking"],
    technologies: ["HTML", "CSS", "JavaScript"],
    ...overrides,
  });
}

test("Employee Expense Tracker does not recommend a generic to-do list with the same stack", () => {
  const project = relevanceCandidate();
  const result = scoreProject(expenseBrief, project);
  const relevance = assessProjectRelevance(expenseBrief, project);

  assert.equal(relevance.eligible, false);
  assert.match(relevance.reason ?? "", /technology overlap alone is insufficient/i);
  assert.equal(result.relevance.eligible, false);
  const weightedScore = Math.round(result.criteria.reduce((sum, criterion) => sum + criterion.score * criterion.weight, 0) / 10) / 10;
  assert.equal(result.score, weightedScore);
});

test("a genuine task-management project qualifies for a task-management request", () => {
  assert.equal(assessProjectRelevance(todoBrief, relevanceCandidate()).eligible, true);
});

test("a genuine expense-management project qualifies for an expense request", () => {
  const project = relevanceCandidate({
    id: "expense-app",
    title: "Expense and Reimbursement Tracker",
    summary: "Records employee expenses, transactions, and reimbursements with budget reports.",
    domain: "Financial operations",
    capabilities: ["expense records", "transaction tracking", "budgets", "reimbursements"],
  });
  assert.equal(assessProjectRelevance(expenseBrief, project).eligible, true);
});

test("domain relevance remains true when a required technology is missing and the gap is critical", () => {
  const result = scoreProject(todoBrief, relevanceCandidate({ technologies: ["Python"] }));
  assert.equal(result.relevance.eligible, true);
  assert.equal(result.classification, "critical_gap");
  assert.ok(result.criticalFlags.some((flag) => flag.includes("None of the required technologies")));
});

test("technology overlap alone and zero domain/capability relevance cannot pass the gate", () => {
  const project = relevanceCandidate({
    title: "Generic Portfolio Website",
    summary: "A personal portfolio with project cards and contact details.",
    domain: null,
    capabilities: ["portfolio display", "contact form"],
  });
  assert.equal(assessProjectRelevance(expenseBrief, project).eligible, false);
});

test("supported task-management synonyms and finance synonyms are treated as related evidence", () => {
  assert.equal(assessProjectRelevance({ ...todoBrief, keywords: ["productivity management", "todo list"] }, relevanceCandidate()).eligible, true);
  assert.equal(assessProjectRelevance({ ...expenseBrief, keywords: ["financial transactions", "spending budgets"] }, relevanceCandidate({
    title: "Financial Transactions",
    summary: "A finance tool for tracking spending and budgets.",
    domain: "Accounting",
    capabilities: ["transaction records", "spending budgets"],
  })).eligible, true);
});

test("matching uses the approved brief title, problem summary, and functional requirements as relevance evidence", () => {
  const fullBrief = briefInputFromBrief({
    title: "Employee expense tracker",
    problemSummary: "Employees need to record work expenses and review spending.",
    domain: "Finance",
    targetUsers: ["Employees"],
    businessGoals: ["Improve expense reporting"],
    functionalRequirements: ["Record expense transactions and reimbursements"],
    nonFunctionalRequirements: [],
    constraints: [],
    requiredTechnologies: [],
    preferredTechnologies: [],
    integrations: [],
    budget: null,
    timeline: null,
    deadline: null,
    intendedUse: "pilot",
    successCriteria: ["Reconcile spending"],
    assumptions: [],
    missingInformation: [],
    clarificationQuestions: [],
    acceptanceCriteria: [],
    risks: [],
    keywords: [],
  });
  assert.equal(assessProjectRelevance(fullBrief, relevanceCandidate()).eligible, false);
  assert.equal(assessProjectRelevance(fullBrief, relevanceCandidate({
    title: "Expense Transactions",
    summary: "Records employee expenses and reimbursements.",
    domain: "Financial Operations",
    capabilities: ["expense records", "reimbursements"],
  })).eligible, true);
});

test("Gemini-validated candidates remain available regardless of deterministic relevance", () => {
  const ranked = rankMatches(expenseBrief, [
    relevanceCandidate({ id: "todo", title: "To-do List" }),
    relevanceCandidate({ id: "expense", title: "Expense Tracker", domain: "Finance", capabilities: ["expense records", "transactions"] }),
  ]);
  const { shortlist, others } = splitMentorShortlist(ranked);

  assert.ok(shortlist.some((match) => match.projectId === "expense"));
  assert.ok(shortlist.some((match) => match.projectId === "todo"));
  assert.ok(!others.some((match) => match.projectId === "todo"));
});

test("mentor shortlist shows the honest no-relevant-projects empty state", () => {
  const page = readFileSync("src/app/(dashboard)/mentor/requests/[id]/page.tsx", "utf8");
  assert.match(page, /No relevant student projects found for this request yet\./);
  assert.match(page, /\{matches\.length\} candidates passed Gemini relevance and evidence validation/);
});

test("server decision guard rejects unrelated, stale, demo, archived, or unapproved results", () => {
  const project = relevanceCandidate({ is_demo: false } as Partial<CandidateProject>);
  const safeProject = { ...project, is_demo: false, archived_at: null };
  const base = {
    matchBriefId: "brief-2",
    latestBriefId: "brief-2",
    latestBriefApproved: true,
    aiAssessmentRelevant: true,
    decision: "approved" as const,
    classification: "potential" as const,
    project: safeProject,
  };
  assert.equal(canDecideMatch(base), true);
  assert.equal(canDecideMatch({ ...base, matchBriefId: "brief-1" }), false);
  assert.equal(canDecideMatch({ ...base, latestBriefApproved: false }), false);
  // A mentor decision requires a valid, grounded Gemini relevance assessment.
  assert.equal(canDecideMatch({ ...base, aiAssessmentRelevant: false }), false);
  assert.equal(canDecideMatch({ ...base, project: { ...safeProject, is_demo: true } }), false);
  assert.equal(canDecideMatch({ ...base, project: { ...safeProject, archived_at: "2026-11-20" } }), false);
  assert.equal(canDecideMatch({ ...base, classification: "critical_gap" }), false);
  assert.equal(canDecideMatch({ ...base, classification: "critical_gap", decision: "rejected" }), true);

  const actions = readFileSync("src/app/(dashboard)/mentor/requests/actions.ts", "utf8");
  assert.match(actions, /if \(!project \|\| !canDecideMatch\(/);
});

const currentApproved = {
  briefQueryFailed: false,
  hasBrief: true,
  briefValid: true,
  briefApproved: true,
  resultsQueryFailed: false,
  eligibleLatestResultCount: 0,
  matchingGenerated: true,
  matchingAttemptFailed: false,
};

test("client sees every approved eligible result for the latest brief, including weak and critical-gap scores", () => {
  const eligibleProjects = selectEligibleStudentProjects([
    { id: "low", is_demo: false, archived_at: null },
    { id: "critical", is_demo: false, archived_at: null },
    { id: "old", is_demo: false, archived_at: null },
    { id: "pending", is_demo: false, archived_at: null },
    { id: "demo", is_demo: true, archived_at: null },
    { id: "archived", is_demo: false, archived_at: "2026-11-20T00:00:00Z" },
  ]);
  const eligibleProjectIds = new Set(eligibleProjects.map((project) => project.id));
  const selection = selectCurrentClientVisibleMatches([
    { id: "weak-current", student_project_id: "low", brief_id: "brief-2", mentor_status: "approved", score: 24, classification: "weak" },
    { id: "critical-current", student_project_id: "critical", brief_id: "brief-2", mentor_status: "approved", score: 18, classification: "critical_gap" },
    { id: "older-approved", student_project_id: "old", brief_id: "brief-1", mentor_status: "approved", score: 95, classification: "strong" },
    { id: "current-pending", student_project_id: "pending", brief_id: "brief-2", mentor_status: "pending", score: 89, classification: "strong" },
    { id: "demo-result", student_project_id: "demo", brief_id: "brief-2", mentor_status: "approved", score: 90, classification: "strong" },
    { id: "archived-result", student_project_id: "archived", brief_id: "brief-2", mentor_status: "approved", score: 91, classification: "strong" },
  ], "brief-2", eligibleProjectIds);

  assert.deepEqual(selection.visibleRows.map((row) => row.id), ["weak-current", "critical-current"]);
  assert.deepEqual(selection.displayedMatches.map((row) => row.score), [24, 18]);
  assert.deepEqual(selection.displayedMatches.map((row) => row.classification), ["weak", "critical_gap"]);
});

test("an approved brief with no completed run reports matching not generated", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 0,
    displayedMatchCount: 0,
    eligibleLatestResultCount: 0,
    totalLatestResultCount: 0,
    pendingReviewCount: 0,
    matchingGenerated: false,
  });
  assert.equal(result.state, "matching_not_generated");
  assert.match(clientMatchingEmptyMessage(result.state), /has not been generated/);
});

test("a failed Gemini relevance pass reports matching unavailable instead of empty or ready", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 0,
    displayedMatchCount: 0,
    totalLatestResultCount: 0,
    pendingReviewCount: 0,
    matchingGenerated: false,
    matchingAttemptFailed: true,
  });
  assert.equal(result.state, "matching_unavailable");
  assert.match(clientMatchingEmptyMessage(result.state), /Matching analysis could not be completed or validated/);
});

test("a completed run with no relevant candidates reports no relevant matches", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 0,
    displayedMatchCount: 0,
    eligibleLatestResultCount: 0,
    totalLatestResultCount: 0,
    pendingReviewCount: 0,
    matchingGenerated: true,
  });
  assert.equal(result.state, "no_relevant_matches");
  assert.match(clientMatchingEmptyMessage(result.state), /Gemini did not validate enough relevant, evidence-backed active student projects/i);
});

test("an unapproved latest brief gets approval guidance", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    briefApproved: false,
    visibleMatchCount: 0,
    displayedMatchCount: 0,
    eligibleLatestResultCount: 0,
    totalLatestResultCount: 0,
    pendingReviewCount: 0,
    matchingGenerated: false,
  });
  assert.equal(result.state, "approval_required");
  assert.match(clientMatchingEmptyMessage(result.state), /Approve the latest valid brief/);
});

test("pending results show review pending without exposing their details", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 0,
    displayedMatchCount: 0,
    eligibleLatestResultCount: 3,
    totalLatestResultCount: 3,
    pendingReviewCount: 3,
  });
  assert.equal(result.state, "review_pending");
  assert.equal(result.reviewProgress, "pending");
  assert.match(clientMatchingEmptyMessage(result.state), /awaiting mentor review/);
});

test("results that were all rejected by the mentor are not exposed to the client", () => {
  const selection = selectCurrentClientVisibleMatches([
    { id: "rejected", student_project_id: "project-1", brief_id: "brief-2", mentor_status: "rejected", score: 86, classification: "strong" },
  ], "brief-2", new Set(["project-1"]));
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: selection.visibleRows.length,
    displayedMatchCount: selection.displayedMatches.length,
    eligibleLatestResultCount: 1,
    totalLatestResultCount: 1,
    pendingReviewCount: 0,
  });

  assert.deepEqual(selection.displayedMatches, []);
  assert.equal(result.state, "no_client_visible_matches");
  assert.match(clientMatchingEmptyMessage(result.state), /no mentor-approved matches/);
});

test("mentor-approved low-score matches remain visible and mark matches ready", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 2,
    displayedMatchCount: 2,
    eligibleLatestResultCount: 2,
    totalLatestResultCount: 2,
    pendingReviewCount: 0,
  });
  assert.equal(result.state, "matches_ready");
  assert.equal(clientMatchBadgeLabel("matched", result.state), "Matches ready");
});

test("eligible mentor-approved results are marked ready", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 1,
    displayedMatchCount: 1,
    eligibleLatestResultCount: 1,
    totalLatestResultCount: 1,
    pendingReviewCount: 0,
  });
  assert.equal(result.state, "matches_ready");
  assert.equal(clientMatchBadgeLabel("matched", result.state), "Matches ready");
});

test("a stale matched request does not imply current visible matches or mentor review", () => {
  const result = deriveClientMatchingState({
    ...currentApproved,
    visibleMatchCount: 0,
    displayedMatchCount: 0,
    eligibleLatestResultCount: 0,
    totalLatestResultCount: 0,
    pendingReviewCount: 0,
    matchingGenerated: false,
  });
  assert.equal(clientMatchBadgeLabel("matched", result.state), "Matching not generated");
  assert.equal(clientRequestProgressStep("matched", result.reviewProgress), 0);
});

test("client match details use the authenticated query and approved-match RLS", () => {
  const page = readFileSync("src/app/(dashboard)/client/requests/[id]/page.tsx", "utf8");
  const migration = readFileSync("supabase/migrations/004_student_projects_and_matches.sql", "utf8");
  const runStateMigration = readFileSync("supabase/migrations/009_matching_run_state.sql", "utf8");
  const transitionMigration = readFileSync("supabase/migrations/010_invalidate_pre_ai_matching_runs.sql", "utf8");
  assert.match(page, /\.eq\("created_by", user\.id\)/);
  assert.match(page, /supabase\.from\("match_results"\)[\s\S]*\.eq\("client_request_id", request\.id\)[\s\S]*\.eq\("brief_id", latest\.id\)[\s\S]*\.eq\("mentor_status", "approved"\)/);
  assert.match(page, /student_projects!inner\(id, title, summary, domain, capabilities, technologies, is_demo, archived_at\)/);
  assert.match(page, /selectEligibleStudentProjects\(allResultRows\.flatMap\(\(row\) => row\.project\)\)/);
  assert.match(page, /Number\(match\.score\)\.toFixed\(1\)/);
  assert.match(page, /critical_gap: \{ label: "Critical requirement not met"/);
  assert.match(migration, /Clients read approved matches for own requests[\s\S]*mentor_status = 'approved'[\s\S]*r\.created_by = auth\.uid\(\)/);
  assert.match(page, /request\.matching_brief_id === latest\.id/);
  assert.doesNotMatch(page, /assessProjectRelevance\(briefInput, project\)\.eligible/);
  assert.match(runStateMigration, /matching_brief_id/);
  assert.match(runStateMigration, /matching_completed_at/);
  assert.match(transitionMigration, /SET matching_brief_id = NULL,[\s\S]*matching_completed_at = NULL/);
  assert.doesNotMatch(transitionMigration, /DELETE\s+FROM\s+public\.match_results/i);
});

test("mentor review progress distinguishes pending decisions from completed review", () => {
  assert.equal(clientRequestProgressStep("matched", "pending"), 1);
  assert.equal(clientRequestProgressStep("matched", "complete"), 2);
  assert.equal(clientRequestProgressStep("matched", "not_started"), 0);
});

test("matching keeps deterministic scores and applies Gemini only as a relevance gate", () => {
  const runner = readFileSync("src/lib/matching/run.ts", "utf8");
  const engine = readFileSync("src/lib/matching/engine.ts", "utf8");
  const clientActions = readFileSync("src/app/(dashboard)/client/requests/actions.ts", "utf8");
  const mentorActions = readFileSync("src/app/(dashboard)/mentor/requests/actions.ts", "utf8");
  assert.match(runner, /rankMatches\(input, candidates\)/);
  assert.match(runner, /assessCandidatesWithGemini\(brief, candidates/);
  assert.match(runner, /aiAssessmentByProject\.get\(result\.projectId\)\?\.is_relevant === true/);
  assert.match(runner, /score: result\.score/);
  assert.doesNotMatch(engine, /Gemini|generateGeminiJson|generateContent/);
  assert.match(clientActions, /runMatching\(requestId\.data, briefId, parsed\.data\)/);
  assert.match(mentorActions, /runMatching\(id\.data, briefRow\.id, brief\.data\)/);
});
