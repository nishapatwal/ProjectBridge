import { createServiceClient } from "@/lib/supabase/service";
import type { Brief } from "@/lib/briefs/schema";
import {
  rankMatches,
  type Availability,
  type BriefInput,
  type CandidateProject,
  type Maturity,
} from "./engine";

// Callers must confirm the user may act on this request before calling this.
// It runs with elevated access so match rows are written by the server, never by the browser.
export async function runMatching(
  requestId: string,
  briefId: string,
  brief: Brief,
): Promise<{ count: number; error?: string }> {
  const service = createServiceClient();

  const { data: projects, error } = await service
    .from("student_projects")
    .select("*")
    .is("archived_at", null);
  if (error) return { count: 0, error: "Could not load student projects." };
  if (!projects || projects.length === 0) return { count: 0 };

  // Real student submissions are matched first. Sample projects are used only when no real project exists.
  const real = projects.filter((project) => !project.is_demo);
  const pool = real.length > 0 ? real : projects;

  const input: BriefInput = {
    domain: brief.domain,
    keywords: brief.keywords,
    requiredTechnologies: brief.requiredTechnologies,
    preferredTechnologies: brief.preferredTechnologies,
    deadline: brief.deadline,
    intendedUse: brief.intendedUse,
  };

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

  const rows = rankMatches(input, candidates).map((result) => ({
    client_request_id: requestId,
    student_project_id: result.projectId,
    brief_id: briefId,
    score: result.score,
    classification: result.classification,
    criterion_scores: {
      projectTitle: result.title,
      criteria: result.criteria,
      nextSteps: result.nextSteps,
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

  const { error: saveError } = await service
    .from("match_results")
    .upsert(rows, { onConflict: "client_request_id,student_project_id" });
  if (saveError) return { count: 0, error: "Could not save match results." };

  // Remove results from earlier runs that no longer apply, such as sample projects once real ones exist.
  const keepIds = rows.map((row) => row.student_project_id);
  const { error: cleanupError } = await service
    .from("match_results")
    .delete()
    .eq("client_request_id", requestId)
    .not("student_project_id", "in", `(${keepIds.join(",")})`);
  if (cleanupError) console.error("runMatching cleanup failed:", cleanupError.message);

  return { count: rows.length };
}
