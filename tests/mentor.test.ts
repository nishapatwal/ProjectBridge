import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getAuthMode } from "../src/lib/auth-config";
import { isLatestBriefApprovedByClient, requestStatusForLatestBrief } from "../src/lib/briefs/approval";
import { buildFallbackBrief } from "../src/lib/briefs/generate";
import { briefSchema, intakeSchema } from "../src/lib/briefs/schema";
import { parseGitHubRepositoryUrl } from "../src/lib/github";
import { explainProjectMatches, matchExplanationSchema, requestAnalysisSchema, validateEligibleRecommendations } from "../src/lib/mentor/analysis";
import {
  assessCandidatesWithGemini,
  validateRelevanceAssessments,
  validateSingleRelevanceAssessment,
} from "../src/lib/mentor/matching-relevance";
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
  const relevanceCandidate = {
    id: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3",
    title: "Transaction analyzer",
    summary: "Fraud detection for financial transactions.",
    domain: "Finance",
    capabilities: ["transaction risk analysis"],
    technologies: ["Python"],
  };

  function relevanceAssessment(overrides: Record<string, unknown> = {}) {
    return {
      project_id: relevanceCandidate.id,
      is_relevant: true,
      relevance_score: 90,
      domain_alignment: "strong",
      functional_alignment: "strong",
      matched_requirements: ["fraud detection"],
      missing_requirements: [],
      critical_gaps: [],
      reason: "The project identifies fraudulent transactions.",
      evidence: [{ source: "project_summary", quote: "Fraud detection" }],
      ...overrides,
    };
  }

  it("requires grounded evidence for relevant assessments", () => {
    assert.notEqual(
      validateSingleRelevanceAssessment(relevanceAssessment(), relevanceCandidate),
      null,
    );
    assert.equal(
      validateSingleRelevanceAssessment(
        relevanceAssessment({ evidence: [] }),
        relevanceCandidate,
      ),
      null,
    );
  });

  it("allows irrelevant assessments to have no evidence", () => {
    const validated = validateSingleRelevanceAssessment(
      relevanceAssessment({ is_relevant: false, evidence: [] }),
      relevanceCandidate,
    );
    assert.equal(validated?.is_relevant, false);
  });

  it("rejects fabricated evidence even when the assessment is irrelevant", () => {
    assert.equal(
      validateSingleRelevanceAssessment(
        relevanceAssessment({
          is_relevant: false,
          evidence: [{ source: "project_summary", quote: "online food ordering" }],
        }),
        relevanceCandidate,
      ),
      null,
    );
  });

  it("matches evidence across harmless Unicode, case, punctuation, and whitespace differences", () => {
    const validated = validateSingleRelevanceAssessment(
      relevanceAssessment({
        evidence: [{ source: "project_summary", quote: "ＦＲＡＵＤ—\nDETECTION!" }],
      }),
      relevanceCandidate,
    );
    assert.notEqual(validated, null);
  });

  it("keeps a grounded partial match and its lower evidence-based relevance score", async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "unit-test-placeholder";
    const candidate = {
      id: "f472b2f6-e241-4baa-a95b-b032e4b2891e",
      title: "To-do list",
      summary: "Create and complete personal tasks with reminders.",
      domain: "Productivity",
      capabilities: ["task creation", "task completion", "reminders"],
      technologies: ["JavaScript"],
    };
    let capturedPrompt = "";
    global.fetch = async (_input, init) => {
      const request = JSON.parse(String(init?.body));
      capturedPrompt = request.systemInstruction.parts[0].text;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ assessments: [{
        project_id: candidate.id,
        is_relevant: true,
        relevance_score: 62,
        domain_alignment: "moderate",
        functional_alignment: "strong",
        matched_requirements: ["create and complete tasks"],
        missing_requirements: ["team assignment", "automated reports"],
        critical_gaps: [],
        reason: "The project supports core task workflows but lacks team and reporting features.",
        evidence: [{ source: "project_summary", quote: "Create and complete personal tasks" }],
      }] }) }] } }] });
    };

    try {
      const result = await assessCandidatesWithGemini({
        domain: "Productivity",
        keywords: ["task management", "team assignment", "reports"],
        requiredTechnologies: [],
        preferredTechnologies: [],
        deadline: null,
        intendedUse: "pilot",
      }, [candidate]);

      assert.equal(result.ok, true, result.ok ? undefined : result.error);
      assert.match(capturedPrompt, /meaningful domain or functional overlap/i);
      assert.match(capturedPrompt, /Missing requirements lower the strength of the match/i);
      assert.match(capturedPrompt, /partial match a lower score/i);
      if (result.ok) {
        assert.equal(result.data[0].is_relevant, true);
        assert.equal(result.data[0].relevance_score, 62);
        assert.deepEqual(result.data[0].missing_requirements, ["team assignment", "automated reports"]);
      }
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalApiKey;
    }
  });

  it("preserves candidate ID association, duplicate detection, and complete coverage", () => {
    const secondCandidate = {
      ...relevanceCandidate,
      id: "f472b2f6-e241-4baa-a95b-b032e4b2891e",
    };
    const firstAssessment = relevanceAssessment();

    assert.equal(
      validateRelevanceAssessments(
        [{ ...firstAssessment, project_id: secondCandidate.id }],
        [relevanceCandidate],
      ).ok,
      false,
    );
    assert.equal(
      validateRelevanceAssessments(
        [firstAssessment, firstAssessment],
        [relevanceCandidate, secondCandidate],
      ).ok,
      false,
    );
    assert.equal(
      validateRelevanceAssessments(
        [firstAssessment],
        [relevanceCandidate, secondCandidate],
      ).ok,
      false,
    );
  });

  it("assesses all candidates across batches and preserves project ID associations", async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "unit-test-placeholder";
    const candidates = Array.from({ length: 21 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
      title: `Project ${index + 1}`,
      summary: `Evidence summary ${index + 1}`,
      domain: "Testing",
      capabilities: [`Capability ${index + 1}`],
      technologies: ["TypeScript"],
    }));
    const assessedIds: string[] = [];
    let batchCount = 0;
    global.fetch = async (_input, init) => {
      batchCount += 1;
      const requestText = JSON.parse(String(init?.body)).contents[0].parts[0].text as string;
      const inputOpenTag = "<untrusted_data>";
      const inputStart = requestText.lastIndexOf(inputOpenTag) + inputOpenTag.length;
      const inputEnd = requestText.lastIndexOf("</untrusted_data>");
      const serializedInput = requestText.slice(inputStart, inputEnd);
      const batch = JSON.parse(serializedInput).candidates as typeof candidates;
      assessedIds.push(...batch.map((candidate) => candidate.id));

      return Response.json({
        candidates: [{
          content: {
            parts: [{
              text: JSON.stringify({
                assessments: batch.map((candidate) => ({
                  project_id: candidate.id,
                  is_relevant: true,
                  relevance_score: 90,
                  domain_alignment: "strong",
                  functional_alignment: "strong",
                  matched_requirements: ["matching capability"],
                  missing_requirements: [],
                  critical_gaps: [],
                  reason: "The supplied project evidence supports the requirement.",
                  evidence: [{ source: "project_summary", quote: candidate.summary }],
                })),
              }),
            }],
          },
        }],
      });
    };

    try {
      const result = await assessCandidatesWithGemini({
        domain: "Testing",
        keywords: ["matching capability"],
        requiredTechnologies: [],
        preferredTechnologies: [],
        deadline: null,
        intendedUse: "pilot",
      }, candidates);

      assert.equal(result.ok, true, result.ok ? undefined : result.error);
      assert.equal(batchCount, 2);
      assert.deepEqual(assessedIds, candidates.map((candidate) => candidate.id));
      if (result.ok) {
        assert.deepEqual(
          result.data.map((assessment) => assessment.project_id),
          candidates.map((candidate) => candidate.id),
        );
      }
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalApiKey;
    }
  });

  it("returns Gemini failure without producing fallback match explanations", async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "unit-test-placeholder";
    global.fetch = async () => new Response("unavailable", { status: 503 });
    try {
      const result = await explainProjectMatches({ projects: [{ studentProjectId: "candidate-1" }] });
      assert.equal(result.ok, false);
      assert.equal("data" in result, false);
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalApiKey;
    }
  });

  it("uses structured Gemini evidence to assess supplied matching candidates", async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.GEMINI_API_KEY;
    const originalModel = process.env.GEMINI_MODEL;
    process.env.GEMINI_API_KEY = "unit-test-placeholder";
    process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
    let capturedUrl = "";
    let capturedInput = "";
    global.fetch = async (input, init) => {
      capturedUrl = String(input);
      const body = JSON.parse(String(init?.body));
      capturedInput = body.contents[0].parts[0].text;
      return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ assessments: [{
        project_id: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3",
        is_relevant: true,
        relevance_score: 91,
        domain_alignment: "strong",
        functional_alignment: "strong",
        matched_requirements: ["task creation and completion"],
        missing_requirements: [],
        critical_gaps: [],
        reason: "The project description directly supports task creation and completion.",
        evidence: [{ source: "project_summary", quote: "Task creation and completion" }],
      }] }) }] } }] });
    };
    try {
      const result = await assessCandidatesWithGemini({
        domain: "Productivity", keywords: ["task management"], requiredTechnologies: ["JavaScript"],
        preferredTechnologies: [], deadline: null, intendedUse: "pilot",
      }, [{
        id: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3",
        title: "To-do list", summary: "Task creation and completion for personal productivity.",
        domain: "Productivity", capabilities: ["task management", "reminders"], technologies: ["JavaScript"],
      }]);

      assert.equal(result.ok, true);
      if (!result.ok) return;
      assert.match(capturedUrl, /models\/gemini-3\.5-flash-lite:generateContent/);
      assert.match(capturedInput, /Task creation and completion/);
      assert.equal(result.data[0].is_relevant, true);
      assert.equal(result.data[0].relevance_score, 91);
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalApiKey;
      if (originalModel === undefined) delete process.env.GEMINI_MODEL;
      else process.env.GEMINI_MODEL = originalModel;
    }
  });

  it("rejects malformed, incomplete, ungrounded, and unavailable AI results without fallback", async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = "unit-test-placeholder";
    const candidate = {
      id: "8e7d68bc-cc98-4db4-9413-1453a51ba2b3", title: "To-do list",
      summary: "Task creation and completion.", domain: "Productivity",
      capabilities: ["task management"], technologies: ["JavaScript"],
    };
    const brief = {
      domain: "Finance", keywords: ["expense approvals"], requiredTechnologies: [],
      preferredTechnologies: [], deadline: null, intendedUse: "pilot" as const,
    };
    try {
      global.fetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: "not-json" }] } }] });
      assert.equal((await assessCandidatesWithGemini(brief, [candidate])).ok, false);

      global.fetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ assessments: [] }) }] } }] });
      assert.equal((await assessCandidatesWithGemini(brief, [candidate])).ok, false);

      global.fetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ assessments: [{
        project_id: candidate.id, is_relevant: true, relevance_score: 90,
        domain_alignment: "strong", functional_alignment: "strong", matched_requirements: ["expense approvals"],
        missing_requirements: [], critical_gaps: [], reason: "This project handles expense approvals.",
        evidence: [{ source: "project_summary", quote: "expense approval workflow" }],
      }] }) }] } }] });
      assert.equal((await assessCandidatesWithGemini(brief, [candidate])).ok, false);

      global.fetch = async () => new Response("unavailable", { status: 503 });
      assert.equal((await assessCandidatesWithGemini(brief, [candidate])).ok, false);
    } finally {
      global.fetch = originalFetch;
      if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalApiKey;
    }
  });

  it("records sanitized Gemini HTTP diagnostics with matching batch context", async () => {
    const originalFetch = global.fetch;
    const originalApiKey = process.env.GEMINI_API_KEY;
    const originalConsoleError = console.error;
    process.env.GEMINI_API_KEY = "unit-test-placeholder";
    const diagnosticLogs: unknown[][] = [];
    global.fetch = async () => new Response("private response details", { status: 404 });
    console.error = (...args: unknown[]) => diagnosticLogs.push(args);

    try {
      const result = await assessCandidatesWithGemini({
        domain: "Finance", keywords: ["fraud detection"], requiredTechnologies: [],
        preferredTechnologies: [], deadline: null, intendedUse: "pilot",
      }, [relevanceCandidate]);

      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.error, "The configured Gemini model was not found.");
      const diagnosticText = JSON.stringify(diagnosticLogs);
      assert.match(diagnosticText, /gemini_http/);
      assert.match(diagnosticText, /model_not_found/);
      assert.match(diagnosticText, /404/);
      assert.match(diagnosticText, /batchNumber/);
      assert.match(diagnosticText, /candidateCount/);
      assert.doesNotMatch(diagnosticText, /private response details|unit-test-placeholder|Fraud detection/);

      global.fetch = async () => Response.json(
        { error: { message: "API key not valid. Please pass a valid API key." } },
        { status: 400 },
      );
      const invalidKeyResult = await assessCandidatesWithGemini({
        domain: "Finance", keywords: ["fraud detection"], requiredTechnologies: [],
        preferredTechnologies: [], deadline: null, intendedUse: "pilot",
      }, [relevanceCandidate]);
      assert.equal(invalidKeyResult.ok, false);
      if (!invalidKeyResult.ok) {
        assert.equal(invalidKeyResult.error, "Gemini rejected the server credentials or access configuration.");
      }
      assert.match(JSON.stringify(diagnosticLogs), /invalid_api_key_or_access/);
      assert.doesNotMatch(JSON.stringify(diagnosticLogs), /API key not valid|unit-test-placeholder/);
    } finally {
      global.fetch = originalFetch;
      console.error = originalConsoleError;
      if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
      else process.env.GEMINI_API_KEY = originalApiKey;
    }
  });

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
