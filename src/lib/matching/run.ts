import { createServiceClient } from "@/lib/supabase/service";
import type { Brief } from "@/lib/briefs/schema";
import {
  briefInputFromBrief,
  rankMatches,
  type Availability,
  type BriefInput,
  type CandidateProject,
  type Maturity,
} from "./engine";
import { selectEligibleStudentProjects } from "./pipeline";
import { assessCandidatesWithGemini } from "@/lib/mentor/matching-relevance";

function logDatabaseFailure(stage: string, error: { code?: string; status?: number; name?: string }) {
  console.error("Matching database operation failed", {
    stage,
    category: error.code ?? error.name ?? "database_error",
    httpStatus: error.status,
  });
}

// Callers must confirm the user may act on this request before calling this.
// It runs with elevated access so match rows are written by the server, never by the browser.
export async function runMatching(
  requestId: string,
  briefId: string,
  brief: Brief,
): Promise<{ count: number; excludedCount: number; error?: string }> {
  const service = createServiceClient();

  const { data: latestBrief, error: latestBriefError } = await service
    .from("project_briefs")
    .select("id")
    .eq("client_request_id", requestId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (latestBriefError || latestBrief?.id !== briefId) {
    if (latestBriefError) logDatabaseFailure("latest_brief_lookup", latestBriefError);
    return { count: 0, excludedCount: 0, error: "The approved brief changed before matching could finish. Reload the request and try again." };
  }

  const { error: invalidateError } = await service
    .from("client_requests")
    .update({ matching_brief_id: null, matching_completed_at: null })
    .eq("id", requestId);
  if (invalidateError) {
    logDatabaseFailure("matching_state_invalidation", invalidateError);
    return { count: 0, excludedCount: 0, error: "Could not safely reset the previous matching state. Try again later." };
  }

  const failedRun = async (message: string, excludedCount = 0) => {
    const { error: failureStateError } = await service
      .from("client_requests")
      .update({ matching_brief_id: briefId, matching_completed_at: null })
      .eq("id", requestId);
    if (failureStateError) logDatabaseFailure("matching_failure_state_update", failureStateError);
    return {
      count: 0,
      excludedCount,
      error: failureStateError
        ? "Matching analysis is unavailable. No new recommendations were saved. Try again later."
        : message,
    };
  };

  const { data: projects, error } = await service
    .from("student_projects")
    .select("*")
    .is("archived_at", null);
  if (error) {
    logDatabaseFailure("student_project_lookup", error);
    return failedRun("Matching could not load eligible student projects. Retry later.");
  }
  const pool = selectEligibleStudentProjects(projects ?? []);

  const input: BriefInput = briefInputFromBrief(brief);

  const candidates: CandidateProject[] = pool.map((project) => ({
    id: project.id,
    title: project.title,
    summary: project.summary,
    domain: project.domain,
    technologies: project.technologies ?? [],
    capabilities: project.capabilities ?? [],
    maturity: project.maturity as Maturity,
    availability: project.availability as Availability,
    availableFrom: project.available_from,
    completedDeliveries: project.completed_deliveries,
    deliveryEvidence: project.delivery_evidence,
  }));

  const ranked = rankMatches(input, candidates);
  const aiResult = candidates.length > 0
    ? await assessCandidatesWithGemini(brief, candidates.map(({ id, title, summary, domain, capabilities, technologies }) => ({
      id, title, summary, domain, capabilities, technologies,
    })))
    : { ok: true as const, data: [] };
  if (!aiResult.ok) return failedRun(aiResult.error);
  const aiAssessmentByProject = new Map(aiResult.data.map((assessment) => [assessment.project_id, assessment]));
 const recommendable = ranked.filter(
  (result) => aiAssessmentByProject.get(result.projectId)?.is_relevant === true,
);
  const rows = recommendable.map((result) => ({
    client_request_id: requestId,
    student_project_id: result.projectId,
    brief_id: briefId,
    score: result.score,
    classification: result.classification,
    criterion_scores: {
      projectTitle: result.title,
      criteria: result.criteria,
      nextSteps: result.nextSteps,
      aiRelevance: aiAssessmentByProject.get(result.projectId),
    },
    strengths: result.strengths,
    gaps: result.gaps,
    unknowns: result.unknowns,
    critical_flags: result.criticalFlags,
    completeness: result.completeness,
    scoring_version: result.scoringVersion,
    // A new run invalidates earlier mentor decisions.
    mentor_status: "pending",
    decided_by: null,
    decided_at: null,
  }));

  const { data: stillLatestBrief, error: stillLatestBriefError } = await service
    .from("project_briefs")
    .select("id")
    .eq("client_request_id", requestId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (stillLatestBriefError) {
    logDatabaseFailure("latest_brief_recheck", stillLatestBriefError);
    return failedRun("Matching could not verify the approved brief. Retry the run.", ranked.length - recommendable.length);
  }
  if (stillLatestBrief?.id !== briefId) {
    return failedRun("The approved brief changed during matching. Reload and run matching for the latest version.", ranked.length - recommendable.length);
  }

  if (rows.length > 0) {
    const { error: saveError } = await service
      .from("match_results")
      .upsert(rows, { onConflict: "client_request_id,student_project_id" });
    if (saveError) {
      logDatabaseFailure("match_result_upsert", saveError);
      return failedRun("Matching could not save the validated recommendations. Retry the run.", ranked.length - recommendable.length);
    }
  }

  // Remove results from earlier runs that no longer apply, such as sample projects once real ones exist.
  const keepIds = rows.map((row) => row.student_project_id);
  let cleanup = service.from("match_results").delete().eq("client_request_id", requestId);
  if (keepIds.length > 0) cleanup = cleanup.not("student_project_id", "in", `(${keepIds.join(",")})`);
  const { error: cleanupError } = await cleanup;
  if (cleanupError) {
    logDatabaseFailure("stale_match_cleanup", cleanupError);
    return failedRun("Matching could not finalize current recommendations. Retry the run.", ranked.length - recommendable.length);
  }

  const { error: completionError } = await service
    .from("client_requests")
    .update({ matching_brief_id: briefId, matching_completed_at: new Date().toISOString() })
    .eq("id", requestId);
  if (completionError) {
    logDatabaseFailure("matching_completion_update", completionError);
    return failedRun("Matching could not record completion. Retry the run.", ranked.length - recommendable.length);
  }

  return { count: rows.length, excludedCount: ranked.length - recommendable.length };
}
