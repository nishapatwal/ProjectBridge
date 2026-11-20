import { test } from "node:test";
import assert from "node:assert/strict";
import {
  WEIGHTS,
  UNKNOWN_SCORE,
  rankMatches,
  scoreProject,
  type BriefInput,
  type CandidateProject,
} from "../src/lib/matching/engine";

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