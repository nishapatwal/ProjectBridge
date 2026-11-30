"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema } from "@/lib/briefs/schema";
import { isLatestBriefApprovedByClient } from "@/lib/briefs/approval";
import { runMatching } from "@/lib/matching/run";
import { selectEligibleStudentProjects } from "@/lib/matching/pipeline";
import { analyzeClientRequest, discoverOpenSourceRepositories, explainProjectMatches, validateEligibleRecommendations } from "@/lib/mentor/analysis";
import { getGitHubEvidence } from "@/lib/github";
import { requestDecisionSchema } from "@/lib/mentor/review-schema";

const idSchema = z.string().uuid();

type MentorSession = Awaited<ReturnType<typeof requireRole>>;

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

async function loadAssignedRequest({ supabase, user }: MentorSession, requestId: string, path: string) {
  const { data: request } = await supabase
    .from("client_requests")
    .select("id, status, assigned_mentor_id, created_by")
    .eq("id", requestId)
    .maybeSingle();
  if (!request || request.assigned_mentor_id !== user.id) {
    fail(path, "Only the assigned mentor can do this.");
  }
  if (request.status === "closed") fail(path, "This request was withdrawn by the client.");
  return request;
}

export async function claimRequestAction(formData: FormData) {
  const { supabase, user } = await requireRole("mentor");
  const id = idSchema.safeParse(formData.get("requestId"));
  if (!id.success) redirect("/mentor/requests");
  const path = `/mentor/requests/${id.data}`;

  const { data, error } = await supabase
    .from("client_requests")
    .update({ assigned_mentor_id: user.id, status: "under_review", updated_at: new Date().toISOString() })
    .eq("id", id.data)
    .is("assigned_mentor_id", null)
    .in("status", ["submitted", "brief_approved", "matched"])
    .select("id");

  if (error || !data || data.length === 0) {
    fail(path, "Could not claim this request. It may already be assigned.");
  }
  await supabase.from("mentor_request_reviews").insert({
    client_request_id: id.data,
    mentor_id: user.id,
    event_type: "claimed",
    payload: {},
  });
  revalidatePath(path);
  revalidatePath("/mentor/requests");
  redirect(path);
}

export async function decideRequestAction(formData: FormData) {
  const session = await requireRole("mentor");
  const parsed = requestDecisionSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const id = idSchema.safeParse(formData.get("requestId"));
    redirect(id.success
      ? `/mentor/requests/${id.data}?error=${encodeURIComponent(parsed.error.issues[0].message)}`
      : "/mentor/requests");
  }

  const path = `/mentor/requests/${parsed.data.requestId}`;
  const request = await loadAssignedRequest(session, parsed.data.requestId, path);
  if (["approved", "rejected", "revision_requested"].includes(request.status)
    && parsed.data.decision !== "feedback") {
    fail(path, "This request already has a mentor decision. The client must submit an updated version before a new decision.");
  }
  const { error } = await session.supabase.rpc("record_mentor_decision", {
    p_request_id: parsed.data.requestId,
    p_decision: parsed.data.decision,
    p_feedback: parsed.data.feedback,
  });
  if (error) fail(path, "Could not record the decision, review history, and client notification.");

  revalidatePath(path);
  revalidatePath("/mentor/requests");
  revalidatePath(`/client/requests/${parsed.data.requestId}`);
  revalidatePath("/client/dashboard");
  const notice = parsed.data.decision === "approved" ? "Request approved"
    : parsed.data.decision === "rejected" ? "Request not approved"
      : parsed.data.decision === "revision_requested" ? "Changes requested"
        : "Mentor feedback sent";
  redirect(`${path}?notice=${encodeURIComponent(`${notice}; the client was notified.`)}`);
}

export async function runMatchingAction(formData: FormData) {
  const session = await requireRole("mentor");
  const id = idSchema.safeParse(formData.get("requestId"));
  if (!id.success) redirect("/mentor/requests");
  const path = `/mentor/requests/${id.data}`;
  const request = await loadAssignedRequest(session, id.data, path);
  if (["rejected", "revision_requested"].includes(request.status)) {
    fail(path, "The client must submit an updated request before matching can run.");
  }

  const { data: briefRow } = await session.supabase
    .from("project_briefs")
    .select("id, version, content, approval_status, approved_by, approved_at")
    .eq("client_request_id", id.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!briefRow || !isLatestBriefApprovedByClient([briefRow], request.created_by)) {
    fail(path, "The latest brief needs client approval before matching can run.");
  }

  const brief = briefSchema.safeParse(briefRow.content);
  if (!brief.success) fail(path, "The approved brief is not valid.");

  const result = await runMatching(id.data, briefRow.id, brief.data);
  if (result.error) fail(path, result.error);
  if (result.count === 0) fail(path, "No active real student submissions are available to match. Sample projects are excluded.");

  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("Matching re-run. Earlier decisions were reset.")}`);
}

export async function analyzeRequestAction(formData: FormData) {
  const session = await requireRole("mentor");
  const id = idSchema.safeParse(formData.get("requestId"));
  if (!id.success) redirect("/mentor/requests");
  const path = `/mentor/requests/${id.data}`;
  await loadAssignedRequest(session, id.data, path);

  const { data: request } = await session.supabase
    .from("client_requests")
    .select("title, raw_problem_description, intake, deadline, budget_note, created_at")
    .eq("id", id.data)
    .maybeSingle();
  if (!request) fail(path, "Could not load this client request.");

  const { data: brief } = await session.supabase
    .from("project_briefs")
    .select("version, content, approval_status")
    .eq("client_request_id", id.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  const result = await analyzeClientRequest({
    request: {
      title: request.title,
      problem: request.raw_problem_description.slice(0, 5000),
      intake: request.intake,
      deadline: request.deadline,
      budget: request.budget_note,
      createdAt: request.created_at,
    },
    latestBrief: brief ? { version: brief.version, approvalStatus: brief.approval_status, content: brief.content } : null,
  });
  if (!result.ok) fail(path, result.error);

  const { error } = await session.supabase.from("mentor_request_reviews").insert({
    client_request_id: id.data,
    mentor_id: session.user.id,
    event_type: "analysis",
    payload: { kind: "request_analysis", analysis: result.data },
  });
  if (error) fail(path, "Gemini analysis completed, but it could not be saved to review history.");

  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("Gemini analysis saved for mentor review. It did not make a decision.")}`);
}

export async function analyzeMatchesAction(formData: FormData) {
  const session = await requireRole("mentor");
  const id = idSchema.safeParse(formData.get("requestId"));
  if (!id.success) redirect("/mentor/requests");
  const path = `/mentor/requests/${id.data}`;
  await loadAssignedRequest(session, id.data, path);

  const { data: request } = await session.supabase
    .from("client_requests")
    .select("title, raw_problem_description, intake")
    .eq("id", id.data)
    .maybeSingle();
  const { data: matches } = await session.supabase
    .from("match_results")
    .select("student_project_id, score, classification, strengths, gaps, unknowns, critical_flags, completeness")
    .eq("client_request_id", id.data)
    .neq("classification", "critical_gap")
    .order("score", { ascending: false });
  if (!request) fail(path, "Could not load this client request.");
  if (!matches?.length) fail(path, "There are no eligible projects to recommend. Run deterministic matching or review its critical gaps first.");

  const projectIds = matches.map((match) => match.student_project_id);
  const { data: projects } = await session.supabase
    .from("student_projects")
    .select("id, owner_id, title, summary, domain, technologies, capabilities, maturity, github_url, demo_url, is_demo, archived_at")
    .in("id", projectIds);
  const projectRows = projects ?? [];
  projectRows.sort((a, b) => projectIds.indexOf(a.id) - projectIds.indexOf(b.id));
  const realProjectRows = selectEligibleStudentProjects(projectRows);
  if (!realProjectRows.length) fail(path, "No real student projects are currently eligible for AI recommendations.");
  const ownerIds = Array.from(new Set(realProjectRows.flatMap((project) => project.owner_id ? [project.owner_id] : [])));
  const { data: studentProfiles } = ownerIds.length
    ? await session.supabase.from("student_profiles").select("profile_id, skills").in("profile_id", ownerIds)
    : { data: [] };
  const skillsByOwner = new Map((studentProfiles ?? []).map((profile) => [profile.profile_id, profile.skills ?? []]));
  const projectData = await Promise.all(realProjectRows.slice(0, 5).map(async (project) => {
    const repository = project.github_url ? await getGitHubEvidence(project.github_url) : null;
    const match = matches.find((candidate) => candidate.student_project_id === project.id);
    return {
      studentProjectId: project.id,
      listedSkills: project.owner_id ? skillsByOwner.get(project.owner_id) ?? [] : [],
      project: {
        title: project.title,
        summary: project.summary,
        domain: project.domain,
        technologies: project.technologies,
        capabilities: project.capabilities,
        maturity: project.maturity,
        githubUrl: project.github_url,
        demoUrl: project.demo_url,
      },
      deterministicMatch: match,
      repositoryEvidence: repository?.ok ? repository.data : repository ? { unavailable: repository.error } : { unavailable: "No GitHub repository URL is listed." },
    };
  }));

  const result = await explainProjectMatches({
    request: { title: request.title, problem: request.raw_problem_description, intake: request.intake },
    projects: projectData,
  });
  if (!result.ok) fail(path, result.error);

  const validatedRecommendations = validateEligibleRecommendations(
    result.data.explanations,
    projectData.map((project) => project.studentProjectId),
  );
  if (!validatedRecommendations.ok) {
    fail(path, "Gemini could not evaluate every eligible project. Try again later.");
  }
  const explanations = validatedRecommendations.data;
  const { error } = await session.supabase.from("mentor_request_reviews").insert({
    client_request_id: id.data,
    mentor_id: session.user.id,
    event_type: "analysis",
    payload: { kind: "match_explanations", explanations },
  });
  if (error) fail(path, "The explanation completed, but it could not be saved to review history.");

  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("AI explanations saved. Deterministic scores and critical gaps remain unchanged.")}`);
}

export async function discoverRepositoriesAction(formData: FormData) {
  const session = await requireRole("mentor");
  const id = idSchema.safeParse(formData.get("requestId"));
  if (!id.success) redirect("/mentor/requests");
  const path = `/mentor/requests/${id.data}`;
  await loadAssignedRequest(session, id.data, path);

  const { data: request } = await session.supabase
    .from("client_requests")
    .select("title, raw_problem_description, intake")
    .eq("id", id.data)
    .maybeSingle();
  const { data: brief } = await session.supabase
    .from("project_briefs")
    .select("content")
    .eq("client_request_id", id.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!request) fail(path, "Could not load this client request.");

  const result = await discoverOpenSourceRepositories({
    request: { title: request.title, problem: request.raw_problem_description, intake: request.intake },
    latestBrief: brief?.content ?? null,
  });
  if (!result.ok) fail(path, result.error);

  const { error } = await session.supabase.from("mentor_request_reviews").insert({
    client_request_id: id.data,
    mentor_id: session.user.id,
    event_type: "analysis",
    payload: { kind: "github_resources", ...result.data },
  });
  if (error) fail(path, "The repository review completed, but it could not be saved.");

  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("Real GitHub repositories retrieved and reviewed.")}`);
}

export async function decideMatchAction(formData: FormData) {
  const session = await requireRole("mentor");
  const matchId = idSchema.safeParse(formData.get("matchId"));
  const requestId = idSchema.safeParse(formData.get("requestId"));
  const decision = formData.get("decision");
  if (!matchId.success || !requestId.success || (decision !== "approved" && decision !== "rejected")) {
    redirect("/mentor/requests");
  }
  const path = `/mentor/requests/${requestId.data}`;
  const request = await loadAssignedRequest(session, requestId.data, path);
  if (["rejected", "revision_requested"].includes(request.status)) {
    fail(path, "The client must submit an updated request before match decisions can continue.");
  }
  if (request.status === "needs_clarification") {
    fail(path, "This request is waiting for the client to clarify. Decide after they respond.");
  }

  const { supabase, user } = session;
  const { data: match } = await supabase
    .from("match_results")
    .select("id, classification, student_project_id")
    .eq("id", matchId.data)
    .eq("client_request_id", requestId.data)
    .maybeSingle();
  if (!match) fail(path, "Match not found.");
  const { data: project } = await supabase
    .from("student_projects")
    .select("id, is_demo, archived_at")
    .eq("id", match.student_project_id)
    .maybeSingle();
  if (!project || selectEligibleStudentProjects([project]).length === 0) {
    fail(path, "Only active real student projects can receive mentor decisions.");
  }
  if (decision === "approved" && match.classification === "critical_gap") {
    fail(path, "A match with a critical gap cannot be approved.");
  }

  const { data: updated, error } = await supabase
    .from("match_results")
    .update({ mentor_status: decision, decided_by: user.id, decided_at: new Date().toISOString() })
    .eq("id", matchId.data)
    .select("id");
  if (error || !updated || updated.length === 0) fail(path, "Could not save your decision.");

  const { count } = await supabase
    .from("match_results")
    .select("id", { count: "exact", head: true })
    .eq("client_request_id", requestId.data)
    .eq("mentor_status", "approved");

  await supabase
    .from("client_requests")
    .update({ status: (count ?? 0) > 0 ? "matched" : "brief_approved", updated_at: new Date().toISOString() })
    .eq("id", requestId.data);

  revalidatePath(path);
  revalidatePath("/mentor/requests");
  redirect(`${path}?notice=${encodeURIComponent(`Match ${decision}.`)}`);
}

const returnSchema = z.object({
  requestId: z.string().uuid(),
  note: z.string().trim().min(10, "Explain what the client should clarify (at least 10 characters).").max(1000),
});

export async function returnForClarificationAction(formData: FormData) {
  const parsed = returnSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const id = idSchema.safeParse(formData.get("requestId"));
    redirect(id.success
      ? `/mentor/requests/${id.data}?error=${encodeURIComponent(parsed.error.issues[0].message)}`
      : "/mentor/requests");
  }
  const decisionForm = new FormData();
  decisionForm.set("requestId", parsed.data.requestId);
  decisionForm.set("decision", "revision_requested");
  decisionForm.set("feedback", parsed.data.note);
  await decideRequestAction(decisionForm);
}
