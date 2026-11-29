import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAuthMode } from "../src/lib/auth-config";
import { parseGitHubRepositoryUrl } from "../src/lib/github";
import { matchExplanationSchema, requestAnalysisSchema } from "../src/lib/mentor/analysis";
import { requestDecisionSchema } from "../src/lib/mentor/review-schema";
import { isUserRole } from "../src/types";

describe("Mentor access and review validation", () => {
  it("fails closed in production when Supabase is not configured", () => {
    assert.equal(getAuthMode({ NODE_ENV: "production" }), "unconfigured");
  });

  it("uses demo mode only outside production when Supabase is absent", () => {
    assert.equal(getAuthMode({ NODE_ENV: "development" }), "demo");
  });

  it("recognizes only the three ProjectBridge roles", () => {
    assert.equal(isUserRole("mentor"), true);
    assert.equal(isUserRole("admin"), false);
    assert.equal(isUserRole(undefined), false);
  });

  it("requires useful feedback for negative and revision decisions", () => {
    const base = { requestId: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3" };
    assert.equal(requestDecisionSchema.safeParse({ ...base, decision: "approved" }).success, true);
    assert.equal(requestDecisionSchema.safeParse({ ...base, decision: "rejected", feedback: "No" }).success, false);
    assert.equal(requestDecisionSchema.safeParse({ ...base, decision: "revision_requested", feedback: "Please clarify deployment constraints." }).success, true);
    assert.equal(requestDecisionSchema.safeParse({ ...base, decision: "admin_approved", feedback: "anything here" }).success, false);
  });
});

describe("Mentor AI and GitHub data validation", () => {
  it("accepts structured analysis only when required fields and enums are valid", () => {
    const valid = {
      problem: "Centralize inventory tracking.",
      intendedProduct: "An inventory dashboard.",
      targetUsers: ["Warehouse staff"],
      expectedOutcomes: ["Fewer stock discrepancies"],
      feasibility: "feasible_with_changes",
      feasibilityRationale: "The scope needs a defined source of inventory data.",
      complexity: "medium",
      risks: ["Unclear data ownership"],
      unclearRequirements: ["No import format was specified"],
      technicalRecommendations: [{ area: "Database", options: ["PostgreSQL"], rationale: "Relational stock records fit the stated needs." }],
      architecture: "A web client backed by a server API and relational store.",
      securityConsiderations: ["Restrict inventory access by organization."],
      mvpScope: ["Import inventory and show stock levels."],
      developmentPhases: [{ name: "MVP", outcomes: ["Basic inventory view"], dependencies: ["Sample inventory data"] }],
      milestones: ["Approve data model"],
      mentorQuestions: ["Which system owns stock quantities?"],
      scopeReductions: ["Defer forecasting to a later phase."],
    };
    assert.equal(requestAnalysisSchema.safeParse(valid).success, true);
    assert.equal(requestAnalysisSchema.safeParse({ ...valid, feasibility: "guaranteed" }).success, false);
  });

  it("accepts only match explanations tied to UUID project IDs", () => {
    const result = matchExplanationSchema.safeParse({
      explanations: [{
        projectId: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3",
        relevance: "The listed project supports inventory counts.",
        strengths: ["Inventory data is already modeled."],
        gaps: ["No audit trail is listed."],
        extensionIdeas: ["Add per-location stock history."],
      }],
    });
    assert.equal(result.success, true);
  });

  it("accepts only direct github.com repository links", () => {
    assert.deepEqual(parseGitHubRepositoryUrl("https://github.com/org/repo"), { owner: "org", repository: "repo" });
    assert.equal(parseGitHubRepositoryUrl("https://github.com.evil.example/org/repo"), null);
    assert.equal(parseGitHubRepositoryUrl("https://example.com/org/repo"), null);
    assert.equal(parseGitHubRepositoryUrl("not a URL"), null);
  });
});

describe("Mentor workflow migration contract", () => {
  it("provides the columns required by the existing Student and Mentor routes", () => {
    const archiveMigration = readFileSync("supabase/migrations/005_student_project_links_and_archive.sql", "utf8");
    const mentorMigration = readFileSync("supabase/migrations/006_mentor_review_workflow.sql", "utf8");
    assert.match(archiveMigration, /ADD COLUMN IF NOT EXISTS archived_at/);
    assert.match(mentorMigration, /ADD COLUMN IF NOT EXISTS mentor_note/);
    assert.match(mentorMigration, /CREATE TABLE IF NOT EXISTS public\.client_request_versions/);
    assert.match(mentorMigration, /CREATE TABLE IF NOT EXISTS public\.mentor_request_reviews/);
    assert.match(mentorMigration, /CREATE TABLE IF NOT EXISTS public\.notifications/);
  });

  it("records request decisions through a protected database function", () => {
    const migration = readFileSync("supabase/migrations/006_mentor_review_workflow.sql", "utf8");
    assert.match(migration, /CREATE OR REPLACE FUNCTION public\.record_mentor_decision/);
    assert.match(migration, /SECURITY DEFINER/);
    assert.match(migration, /REVOKE ALL ON FUNCTION public\.record_mentor_decision/);
    assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.record_mentor_decision.*TO authenticated/);
    assert.match(migration, /CREATE OR REPLACE FUNCTION public\.guard_match_decision_update/);
  });
});
