import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAuthMode } from "../src/lib/auth-config";
import { isLatestBriefApprovedByClient, requestStatusForLatestBrief } from "../src/lib/briefs/approval";
import { buildFallbackBrief } from "../src/lib/briefs/generate";
import { briefSchema, intakeSchema } from "../src/lib/briefs/schema";
import { parseGitHubRepositoryUrl } from "../src/lib/github";
import { matchExplanationSchema, requestAnalysisSchema, validateEligibleRecommendations } from "../src/lib/mentor/analysis";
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

describe("Latest client brief approval gate", () => {
  const clientId = "8e7d68bc-cc98-4db4-9413-1453a51ba2b3";
  const earlierApproval = {
    version: 1,
    approval_status: "approved",
    approved_by: clientId,
    approved_at: "2026-11-01T00:00:00.000Z",
  };

  it("allows matching only when the latest version has client approval metadata", () => {
    const latestApproved = { ...earlierApproval, version: 2 };
    assert.equal(isLatestBriefApprovedByClient([earlierApproval, latestApproved], clientId), true);
  });

  it("blocks an unapproved latest brief even when an earlier version was approved", () => {
    const latestDraft = {
      version: 2,
      approval_status: "draft",
      approved_by: null,
      approved_at: null,
    };
    assert.equal(isLatestBriefApprovedByClient([earlierApproval, latestDraft], clientId), false);
    assert.equal(requestStatusForLatestBrief("brief_approved", false, false), "submitted");
    assert.equal(requestStatusForLatestBrief("brief_approved", false, true), "under_review");
  });

  it("does not treat an approval status without client approval metadata as genuine", () => {
    assert.equal(isLatestBriefApprovedByClient([{
      version: 2,
      approval_status: "approved",
      approved_by: null,
      approved_at: null,
    }], clientId), false);
    assert.equal(requestStatusForLatestBrief("brief_approved", true, false), "brief_approved");
  });
});

describe("Mentor AI and GitHub data validation", () => {
  it("accepts structured analysis only when required fields and enums are valid", () => {
    const valid = {
      problem: "Centralize inventory tracking.",
      intendedProduct: "An inventory dashboard.",
      targetUsers: ["Warehouse staff"],
      expectedOutcomes: ["Fewer stock discrepancies"],
      requiredLanguages: ["TypeScript"],
      frameworks: ["Next.js"],
      backendRequirements: ["Authenticated inventory API"],
      databaseRequirements: ["Store stock levels"],
      deliverables: ["Inventory dashboard"],
      relevantStudentSkills: ["API development"],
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
    const legacyAnalysis = { ...valid };
    delete (legacyAnalysis as Partial<typeof valid>).requiredLanguages;
    delete (legacyAnalysis as Partial<typeof valid>).frameworks;
    delete (legacyAnalysis as Partial<typeof valid>).backendRequirements;
    delete (legacyAnalysis as Partial<typeof valid>).databaseRequirements;
    delete (legacyAnalysis as Partial<typeof valid>).deliverables;
    delete (legacyAnalysis as Partial<typeof valid>).relevantStudentSkills;
    assert.equal(requestAnalysisSchema.safeParse(legacyAnalysis).success, true);
    assert.equal(requestAnalysisSchema.safeParse({ ...valid, feasibility: "guaranteed" }).success, false);
  });

  it("accepts only match explanations tied to UUID project IDs", () => {
    const result = matchExplanationSchema.safeParse({
      explanations: [{
        projectId: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3",
        relevanceScore: 78,
        mentorGuidance: "moderately_relevant",
        relevance: "The listed project supports inventory counts.",
        compatibility: { languages: ["TypeScript"], frameworks: ["Next.js"], skills: ["API development"], technologies: ["PostgreSQL"] },
        requirementComparison: [{ requirement: "Inventory dashboard", status: "partially_supported", evidence: "The description lists stock counts." }],
        strengths: ["Inventory data is already modeled."],
        gaps: ["No audit trail is listed."],
        risks: ["Auditability needs confirmation."],
        extensionIdeas: ["Add per-location stock history."],
      }],
    });
    assert.equal(result.success, true);
    if (!result.success) return;
    assert.equal(validateEligibleRecommendations(result.data.explanations, ["8e7d68bc-cc98-4db4-9413-1453a51ba2b3"]).ok, true);
    assert.equal(validateEligibleRecommendations(result.data.explanations, ["07f230c7-9131-438e-a613-72b379ef96a1"]).ok, false);
    assert.equal(validateEligibleRecommendations([], ["8e7d68bc-cc98-4db4-9413-1453a51ba2b3"]).ok, false);
    assert.equal(matchExplanationSchema.safeParse({ explanations: [{
      projectId: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3",
      relevanceScore: 101,
      mentorGuidance: "highly_relevant",
      relevance: "Invalid score.",
      compatibility: { languages: [], frameworks: [], skills: [], technologies: [] },
      requirementComparison: [], strengths: [], gaps: [], risks: [], extensionIdeas: [],
    }] }).success, false);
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

describe("Client request creation recovery", () => {
  it("validates the deterministic fallback brief without approving it", () => {
    const intake = intakeSchema.parse({
      title: "Improve service scheduling",
      organizationName: "Northwind",
      problem: "Customers cannot reliably schedule service appointments.",
      intendedUse: "pilot",
    });
    assert.equal(briefSchema.safeParse(buildFallbackBrief(intake)).success, true);
  });

  it("uses a unique creation key and retries missing artifacts on the same owned request", () => {
    const page = readFileSync("src/app/(dashboard)/client/requests/new/page.tsx", "utf8");
    const actions = readFileSync("src/app/(dashboard)/client/requests/actions.ts", "utf8");
    const migration = readFileSync("supabase/migrations/007_client_request_creation_key.sql", "utf8");
    assert.match(page, /name="creationKey"/);
    assert.match(migration, /UNIQUE INDEX[\s\S]*created_by, creation_key/);
    assert.match(actions, /onConflict: "client_request_id,version", ignoreDuplicates: true/);
    assert.match(actions, /export async function retryRequestSetupAction/);
    assert.match(actions, /\.eq\("created_by", user\.id\)[\s\S]*ensureInitialRequestArtifacts/);
    assert.match(actions, /approval_status: "draft"/);
  });

  it("creates the history snapshot before attempting brief generation", () => {
    const actions = readFileSync("src/app/(dashboard)/client/requests/actions.ts", "utf8");
    const snapshotWrite = actions.indexOf('from("client_request_versions")');
    const generation = actions.indexOf("await generateBrief(intake)");
    assert.ok(snapshotWrite >= 0 && generation > snapshotWrite);
    assert.match(actions, /The request was saved, but its history snapshot could not be created\. Retry setup/);
  });

  it("keeps request details and project brief editing on separate destinations", () => {
    const requestEditForm = readFileSync("src/components/requests/request-edit-form.tsx", "utf8");
    const briefPage = readFileSync("src/app/(dashboard)/client/requests/[id]/brief/page.tsx", "utf8");
    const briefEditor = readFileSync("src/components/requests/project-brief-editor.tsx", "utf8");
    const actions = readFileSync("src/app/(dashboard)/client/requests/actions.ts", "utf8");
    assert.match(requestEditForm, /href=\{`\/client\/requests\/\$\{request\.id\}\/brief`\}/);
    assert.match(briefPage, /ProjectBriefEditor/);
    assert.match(briefEditor, /name="returnTo" value="brief"/);
    assert.match(actions, /version: latest\.version \+ 1/);
    assert.match(actions, /approval_status: approving \? "approved" : "draft"/);
    assert.match(actions, /const editorPath = formData\.get\("returnTo"\) === "brief"/);
  });
});
