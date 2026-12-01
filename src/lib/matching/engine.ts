import type { Brief } from "@/lib/briefs/schema";

export const SCORING_VERSION = "1.1.0";

export const WEIGHTS = {
  technology: 25,
  domain: 25,
  delivery: 20,
  availability: 15,
  maturity: 15,
} as const;

// Missing data is neither rewarded nor treated as a failure: it gets this reduced
// score, is flagged as unknown, and lowers the completeness indicator.
export const UNKNOWN_SCORE = 40;

export const THRESHOLDS = { strong: 75, potential: 55, minCompleteness: 0.6 } as const;

export type CriterionKey = keyof typeof WEIGHTS;
export type Maturity = "idea" | "prototype" | "functional_mvp" | "tested" | "deployed";
export type Availability = "available" | "limited" | "unavailable" | "unknown";
export type IntendedUse = "experiment" | "pilot" | "production" | "unknown";
export type MatchClass = "strong" | "potential" | "weak" | "needs_more_info" | "critical_gap";

export type RelevanceAssessment = {
  eligible: boolean;
  evidence: string[];
  reason: string | null;
};

export interface BriefInput {
  domain: string | null;
  keywords: string[];
  requiredTechnologies: string[];
  preferredTechnologies: string[];
  deadline: string | null;
  intendedUse: IntendedUse;
}

export interface CandidateProject {
  id: string;
  title: string;
  summary: string;
  domain: string | null;
  technologies: string[];
  capabilities: string[];
  maturity: Maturity;
  availability: Availability;
  availableFrom: string | null;
  completedDeliveries: number | null;
  deliveryEvidence: boolean;
}

export interface CriterionResult {
  key: CriterionKey;
  score: number;
  weight: number;
  known: boolean;
  evidence: string[];
  missing: string[];
  critical: string[];
}

export interface MatchResult {
  projectId: string;
  title: string;
  score: number;
  classification: MatchClass;
  criteria: CriterionResult[];
  strengths: string[];
  gaps: string[];
  unknowns: string[];
  criticalFlags: string[];
  completeness: number;
  nextSteps: string[];
  scoringVersion: string;
  relevance: RelevanceAssessment;
}

const GENERIC_RELEVANCE_WORDS = new Set([
  "a", "an", "the", "and", "or", "for", "with", "from", "into", "to", "of", "in", "on",
  "app", "application", "software", "system", "platform", "project", "solution", "tool", "tools",
  "web", "online", "business", "client", "customer", "employee", "employees", "user", "users",
  "data", "record", "records", "management", "manage", "tracking", "track", "tracker", "based",
  "using", "built", "create", "creating", "support", "supports", "feature", "features", "simple",
  "reminder", "reminders", "report", "reports", "list", "lists",
]);
const RELEVANCE_ALIASES: Record<string, string> = {
  task: "task_management",
  tasks: "task_management",
  todo: "task_management",
  todos: "task_management",
  todolist: "task_management",
  productivity: "task_management",
  worklist: "task_management",
  expense: "financial_operations",
  expenses: "financial_operations",
  expenditure: "financial_operations",
  spending: "financial_operations",
  transaction: "financial_operations",
  transactions: "financial_operations",
  reimbursement: "financial_operations",
  reimbursements: "financial_operations",
  invoice: "financial_operations",
  invoices: "financial_operations",
  budget: "financial_operations",
  budgets: "financial_operations",
  finance: "financial_operations",
  financial: "financial_operations",
  accounting: "financial_operations",
};
const MATURITY_RANK: Record<Maturity, number> = {
  idea: 0,
  prototype: 1,
  functional_mvp: 2,
  tested: 3,
  deployed: 4,
};
// Minimum maturity rank that suits each intended use.
const NEEDED_RANK = { experiment: 1, pilot: 2, production: 3 } as const;

const TECH_ALIASES: Record<string, string> = {
  js: "javascript",
  ecmascript: "javascript",
  es6: "javascript",
  "es6+": "javascript",
  html5: "html",
  css3: "css",
  ts: "typescript",
  reactjs: "react",
  "react.js": "react",
  nodejs: "node",
  "node.js": "node",
  nextjs: "next",
  "next.js": "next",
  postgres: "postgresql",
  mongo: "mongodb",
};

// Compare technology names loosely: lowercase, drop version notes in brackets, then map common aliases.
export function normalizeTech(value: string): string {
  const base = value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const compact = base.replace(/\.js$/, "");
  return TECH_ALIASES[base] ?? TECH_ALIASES[compact] ?? compact;
}

const norm = (s: string) => s.trim().toLowerCase();
const normTech = (s: string) => normalizeTech(s);
const uniqTech = (xs: string[]) => Array.from(new Set(xs.map(normTech).filter(Boolean)));
const uniq = (xs: string[]) => Array.from(new Set(xs.map(norm).filter(Boolean)));

export function briefInputFromBrief(brief: Brief): BriefInput {
  return {
    domain: brief.domain,
    keywords: uniq([
      ...brief.keywords,
      brief.title,
      brief.problemSummary,
      ...brief.businessGoals,
      ...brief.functionalRequirements,
      ...brief.successCriteria,
      ...brief.acceptanceCriteria,
    ]),
    requiredTechnologies: brief.requiredTechnologies,
    preferredTechnologies: brief.preferredTechnologies,
    deadline: brief.deadline,
    intendedUse: brief.intendedUse,
  };
}
function relevanceConcepts(values: string[]): Set<string> {
  const text = values.join(" ").toLowerCase().replace(/\bto[\s-]+do\b/g, "todo");
  return new Set(
    text.split(/[^a-z0-9]+/)
      .filter((token) => token.length > 2 && !GENERIC_RELEVANCE_WORDS.has(token))
      .map((token) => {
        const singular = token.endsWith("ies")
          ? `${token.slice(0, -3)}y`
          : token.endsWith("s") && !token.endsWith("ss") ? token.slice(0, -1) : token;
        return RELEVANCE_ALIASES[token] ?? RELEVANCE_ALIASES[singular] ?? singular;
      }),
  );
}

/** A technology stack can support a match, but cannot establish problem relevance. */
export function assessProjectRelevance(
  brief: BriefInput,
  project: Pick<CandidateProject, "title" | "summary" | "domain" | "capabilities">,
): RelevanceAssessment {
  const briefDomainConcepts = relevanceConcepts([brief.domain ?? ""]);
  const briefProblemConcepts = relevanceConcepts(brief.keywords);
  const projectDomainConcepts = relevanceConcepts([project.domain ?? ""]);
  const projectCapabilityConcepts = relevanceConcepts([
    project.title,
    project.summary,
    ...project.capabilities,
  ]);
  const domainHits = Array.from(briefDomainConcepts).filter((concept) => projectDomainConcepts.has(concept));
  const capabilityHits = Array.from(briefProblemConcepts).filter((concept) => projectCapabilityConcepts.has(concept));
  const evidence = [
    ...(domainHits.length ? [`Project domain supports the brief domain (${domainHits.join(", ")}).`] : []),
    ...(capabilityHits.length ? [`Project title, description, or capabilities support the brief problem (${capabilityHits.join(", ")}).`] : []),
  ];
  const eligible = domainHits.length > 0 || capabilityHits.length > 0;

  return {
    eligible,
    evidence,
    reason: eligible
      ? null
      : "The available project domain, title, description, and capabilities do not support the brief's domain or problem keywords; technology overlap alone is insufficient.",
  };
}

function unknownCriterion(key: CriterionKey, reason: string): CriterionResult {
  return { key, score: UNKNOWN_SCORE, weight: WEIGHTS[key], known: false, evidence: [], missing: [reason], critical: [] };
}

function scoreTechnology(brief: BriefInput, p: CandidateProject): CriterionResult {
  const required = uniqTech(brief.requiredTechnologies);
  const preferred = uniqTech(brief.preferredTechnologies);
  const have = new Set(uniqTech(p.technologies));

  if (required.length === 0 && preferred.length === 0) {
    return unknownCriterion("technology", "The approved brief lists no technologies.");
  }
  if (have.size === 0) {
    return unknownCriterion("technology", "The project does not list its technology stack.");
  }

  const requiredHit = required.filter((t) => have.has(t));
  const preferredHit = preferred.filter((t) => have.has(t));
  const requiredCoverage = required.length ? requiredHit.length / required.length : null;
  const preferredCoverage = preferred.length ? preferredHit.length / preferred.length : null;

  // Required technologies carry 80% of this criterion, preferred ones 20%.
  const ratio =
    requiredCoverage !== null && preferredCoverage !== null
      ? 0.8 * requiredCoverage + 0.2 * preferredCoverage
      : requiredCoverage !== null
        ? requiredCoverage
        : (preferredCoverage as number);

  const evidence: string[] = [];
  if (required.length) evidence.push(`Covers ${requiredHit.length} of ${required.length} required technologies.`);
  if (preferred.length) evidence.push(`Covers ${preferredHit.length} of ${preferred.length} preferred technologies.`);

  const critical: string[] = [];
  if (required.length > 0 && requiredHit.length === 0) {
    critical.push("None of the required technologies appear in the project's stack.");
  }

  return {
    key: "technology",
    score: Math.round(ratio * 100),
    weight: WEIGHTS.technology,
    known: true,
    evidence,
    missing: required.filter((t) => !have.has(t)).map((t) => `Required technology not listed: ${t}`),
    critical,
  };
}

function scoreDomain(brief: BriefInput, p: CandidateProject): CriterionResult {
  const keywords = uniq(brief.keywords);
  const briefDomainConcepts = relevanceConcepts([brief.domain ?? ""]);
  const briefProblemConcepts = relevanceConcepts(keywords);
  if (briefDomainConcepts.size === 0 && briefProblemConcepts.size === 0) {
    return unknownCriterion("domain", "The approved brief has no domain or problem keywords.");
  }
  const projectDomainConcepts = relevanceConcepts([p.domain ?? ""]);
  const projectCapabilityConcepts = relevanceConcepts([p.title, p.summary, ...p.capabilities]);
  const domainHits = Array.from(briefDomainConcepts).filter((concept) => projectDomainConcepts.has(concept));
  const capabilityHits = Array.from(briefProblemConcepts).filter((concept) => projectCapabilityConcepts.has(concept));
  const domainOverlap = briefDomainConcepts.size && projectDomainConcepts.size
    ? domainHits.length / Math.min(briefDomainConcepts.size, projectDomainConcepts.size)
    : 0;
  const keywordCoverage = briefProblemConcepts.size ? capabilityHits.length / briefProblemConcepts.size : 0;

  let ratio: number;
  if (briefDomainConcepts.size && briefProblemConcepts.size) ratio = 0.6 * domainOverlap + 0.4 * keywordCoverage;
  else if (briefDomainConcepts.size) ratio = domainOverlap;
  else ratio = keywordCoverage;

  let score = Math.round(ratio * 100);
  const missing: string[] = [];
  // A shared generic domain label alone is not strong evidence.
  if (briefProblemConcepts.size > 0 && capabilityHits.length === 0) {
    score = Math.min(score, 60);
    missing.push("No project capability matches the client's problem keywords.");
  }

  const evidence: string[] = [];
  if (briefDomainConcepts.size) {
    evidence.push(domainHits.length > 0 ? `Project domain supports "${brief.domain}".` : `Domain differs from "${brief.domain}".`);
  }
  if (briefProblemConcepts.size) evidence.push(`Matches ${capabilityHits.length} of ${briefProblemConcepts.size} distinct problem concepts.`);

  return { key: "domain", score, weight: WEIGHTS.domain, known: true, evidence, missing, critical: [] };
}

function scoreDelivery(p: CandidateProject): CriterionResult {
  if (p.completedDeliveries === null) {
    return unknownCriterion("delivery", "Delivery history is not provided.");
  }
  const n = p.completedDeliveries;
  let score = n === 0 ? 20 : n === 1 ? 60 : n === 2 ? 80 : 100;
  const missing: string[] = [];
  if (n > 0 && !p.deliveryEvidence) {
    score = Math.min(score, 40);
    missing.push("Reported deliveries have no supporting evidence.");
  }
  return {
    key: "delivery",
    score,
    weight: WEIGHTS.delivery,
    known: true,
    evidence: [`${n} completed ${n === 1 ? "delivery" : "deliveries"} reported${p.deliveryEvidence ? " with evidence" : ""}.`],
    missing,
    critical: [],
  };
}

function scoreAvailability(brief: BriefInput, p: CandidateProject): CriterionResult {
  if (p.availability === "unknown") {
    return unknownCriterion("availability", "Availability has not been declared.");
  }
  if (p.availability === "unavailable") {
    return {
      key: "availability",
      score: 0,
      weight: WEIGHTS.availability,
      known: true,
      evidence: [],
      missing: [],
      critical: ["The team is marked unavailable for new work."],
    };
  }

  let score = p.availability === "available" ? 100 : 60;
  const evidence = [p.availability === "available" ? "Declared available." : "Declared limited availability."];
  const missing: string[] = [];
  const critical: string[] = [];

  const deadline = brief.deadline ? Date.parse(brief.deadline) : NaN;
  const from = p.availableFrom ? Date.parse(p.availableFrom) : NaN;
  if (Number.isNaN(deadline)) {
    missing.push("The client gave no deadline, so timeline fit was not checked.");
  } else if (!Number.isNaN(from) && from > deadline) {
    score = 0;
    critical.push(`The team is only available from ${p.availableFrom}, after the client's deadline.`);
  }

  return { key: "availability", score, weight: WEIGHTS.availability, known: true, evidence, missing, critical };
}

function scoreMaturity(brief: BriefInput, p: CandidateProject): CriterionResult {
  const rank = MATURITY_RANK[p.maturity];
  const label = `Declared maturity: ${p.maturity.replace("_", " ")} (self-reported, not certified).`;

  if (brief.intendedUse === "unknown") {
    return {
      key: "maturity",
      score: Math.round((rank / 4) * 100),
      weight: WEIGHTS.maturity,
      known: false,
      evidence: [label],
      missing: ["The client's intended use is unknown, so maturity fit is approximate."],
      critical: [],
    };
  }

  const needed = NEEDED_RANK[brief.intendedUse];
  const meets = rank >= needed;
  return {
    key: "maturity",
    score: meets ? 100 : Math.round((rank / needed) * 100),
    weight: WEIGHTS.maturity,
    known: true,
    evidence: [label],
    missing: meets ? [] : [`Maturity is below what a ${brief.intendedUse} use needs.`],
    critical: [],
  };
}

export function scoreProject(brief: BriefInput, p: CandidateProject): MatchResult {
  const criteria = [
    scoreTechnology(brief, p),
    scoreDomain(brief, p),
    scoreDelivery(p),
    scoreAvailability(brief, p),
    scoreMaturity(brief, p),
  ];

  const weighted = criteria.reduce((sum, c) => sum + c.score * c.weight, 0) / 100;
  const score = Math.round(weighted * 10) / 10;
  const completeness = criteria.filter((c) => c.known).reduce((sum, c) => sum + c.weight, 0) / 100;

  const criticalFlags = criteria.flatMap((c) => c.critical);
  const relevance = assessProjectRelevance(brief, p);
  const unknowns = criteria.filter((c) => !c.known).flatMap((c) => c.missing);
  const gaps = criteria.filter((c) => c.known).flatMap((c) => c.missing);
  const strengths = criteria.filter((c) => c.known && c.score >= 75).flatMap((c) => c.evidence);

  let classification: MatchClass;
  if (criticalFlags.length > 0) classification = "critical_gap";
  else if (completeness < THRESHOLDS.minCompleteness) classification = "needs_more_info";
  else if (score >= THRESHOLDS.strong) classification = "strong";
  else if (score >= THRESHOLDS.potential) classification = "potential";
  else classification = "weak";

  const nextSteps: string[] = [];
  if (criticalFlags.length) nextSteps.push("Resolve or discuss critical gaps before confirming project kickoff.");
  if (unknowns.length) nextSteps.push("Review unknown details and clarify requirements directly with the team.");
  nextSteps.push("Initiate direct contact with the student team to confirm scope and milestones.");

  return {
    projectId: p.id,
    title: p.title,
    score,
    classification,
    criteria,
    strengths,
    gaps,
    unknowns,
    criticalFlags,
    completeness,
    nextSteps,
    scoringVersion: SCORING_VERSION,
    relevance,
  };
}

// Same inputs always give the same order: critical gaps last, then score, title, id.
export function rankMatches(brief: BriefInput, candidates: CandidateProject[]): MatchResult[] {
  return candidates.map((c) => scoreProject(brief, c)).sort((a, b) => {
    const aCritical = a.classification === "critical_gap" ? 1 : 0;
    const bCritical = b.classification === "critical_gap" ? 1 : 0;
    if (aCritical !== bCritical) return aCritical - bCritical;
    if (b.score !== a.score) return b.score - a.score;
    if (a.title !== b.title) return a.title < b.title ? -1 : 1;
    return a.projectId < b.projectId ? -1 : 1;
  });
}
