"use server";
import { createServiceClient } from "@/lib/supabase/service";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema, intakeSchema } from "@/lib/briefs/schema";
import { briefCandidateFromForm, stableJson } from "@/lib/briefs/form";
import { generateBrief } from "@/lib/briefs/generate";

import {
  rankMatches,
  type Availability,
  type BriefInput,
  type CandidateProject,
  type Maturity,
} from "@/lib/matching/engine";

function messageFrom(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "form"}: ${issue.message}`).join("; ");
}

export async function createRequestAction(formData: FormData) {
  const { supabase, user } = await requireRole("client");

  const parsed = intakeSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    redirect(`/client/requests/new?error=${encodeURIComponent(messageFrom(parsed.error))}`);
  }
  const intake = parsed.data;

  const { data: request, error } = await supabase
    .from("client_requests")
    .insert({
      created_by: user.id,
      title: intake.title,
      raw_problem_description: intake.problem,
      intake,
      status: "submitted",
      deadline: intake.deadline ?? null,
      budget_note: intake.budget ?? null,
    })
    .select("id")
    .single();

  if (error || !request) {
    redirect(`/client/requests/new?error=${encodeURIComponent("Could not save the request. Please try again.")}`);
  }

  const generated = await generateBrief(intake);
  const { error: briefError } = await supabase.from("project_briefs").insert({
    client_request_id: request.id,
    version: 1,
    content: generated.brief,
    source: generated.source,
    approval_status: "draft",
    created_by: user.id,
  });

  if (briefError) {
    redirect(`/client/requests/${request.id}?error=${encodeURIComponent("The request was saved but the brief could not be created.")}`);
  }

  revalidatePath("/client/requests");
  redirect(`/client/requests/${request.id}`);
}

export async function saveBriefAction(formData: FormData) {
  
  const { supabase, user } = await requireRole("client");
  
  const requestId = z.string().uuid().safeParse(formData.get("requestId"));
  if (!requestId.success) redirect("/client/requests");
  const path = `/client/requests/${requestId.data}`;
    const { data: owned } = await supabase
    .from("client_requests")
    .select("status")
    .eq("id", requestId.data)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!owned) redirect("/client/requests");
  if (owned.status === "closed") {
    redirect(`${path}?error=${encodeURIComponent("This request was withdrawn and can no longer be changed.")}`);
  }
  const parsed = briefSchema.safeParse(briefCandidateFromForm(formData));
  if (!parsed.success) {
    redirect(`${path}?error=${encodeURIComponent(messageFrom(parsed.error))}`);
  }

  const { data: latest } = await supabase
    .from("project_briefs")
    .select("version, content, source, approval_status")
    .eq("client_request_id", requestId.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!latest) redirect("/client/requests");

  const approving = formData.get("intent") === "approve";
  const changed = stableJson(parsed.data) !== stableJson(latest.content as Record<string, unknown>);

  if (!changed && (!approving || latest.approval_status === "approved")) {
    redirect(`${path}?notice=${encodeURIComponent("No changes to save.")}`);
  }

  // Approved versions are immutable, so every save or approval is a new version row.
  const { data: insertedBrief, error } = await supabase
    .from("project_briefs")
    .insert({
      client_request_id: requestId.data,
      version: latest.version + 1,
      content: parsed.data,
      source: changed ? "manual" : latest.source,
      approval_status: approving ? "approved" : "draft",
      approved_by: approving ? user.id : null,
      approved_at: approving ? new Date().toISOString() : null,
      created_by: user.id,
    })
    .select("id")
    .single();

  if (error || !insertedBrief) {
    redirect(`${path}?error=${encodeURIComponent("Could not save the brief. Please reload and try again.")}`);
  }

  if (approving) {
    const input: BriefInput = {
      domain: parsed.data.domain,
      keywords: parsed.data.keywords,
      requiredTechnologies: parsed.data.requiredTechnologies,
      preferredTechnologies: parsed.data.preferredTechnologies,
      deadline: parsed.data.deadline,
      intendedUse: parsed.data.intendedUse,
    };

    const { data: projects } = await supabase.from("student_projects").select("*");

    let matchCount = 0;
    if (projects && projects.length > 0) {
      const candidates: CandidateProject[] = projects.map((project) => ({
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
      const rows = ranked.map((result) => ({
        client_request_id: requestId.data,
        student_project_id: result.projectId,
        brief_id: insertedBrief.id,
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
      }));

      const { error: matchError } = await supabase
        .from("match_results")
        .upsert(rows, { onConflict: "client_request_id,student_project_id" });

      if (!matchError) {
        matchCount = rows.length;
      }
    }

    await supabase
      .from("client_requests")
      .update({
        status: matchCount > 0 ? "matched" : "brief_approved",
        updated_at: new Date().toISOString(),
      })
      .eq("id", requestId.data);
  }

  revalidatePath(path);
  redirect(
    `${path}?notice=${encodeURIComponent(
      approving ? "Brief approved and candidate matches evaluated." : "Draft saved."
    )}`
  );
}
const detailsSchema = z.object({
  requestId: z.string().uuid(),
  title: z.string().trim().min(5, "Title needs at least 5 characters").max(150),
  problem: z.string().trim().min(20, "Describe the problem in at least 20 characters").max(5000),
  deadline: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date").or(z.literal("")),
  budget: z.string().trim().max(200),
});

export async function updateRequestDetailsAction(formData: FormData) {
  const { supabase, user } = await requireRole("client");

  const parsed = detailsSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const id = z.string().uuid().safeParse(formData.get("requestId"));
    redirect(
      id.success
        ? `/client/requests/${id.data}?error=${encodeURIComponent(messageFrom(parsed.error))}`
        : "/client/requests",
    );
  }
  const { requestId, title, problem, deadline, budget } = parsed.data;
  const path = `/client/requests/${requestId}`;

  const { data: owned } = await supabase
    .from("client_requests")
    .select("id, status")
    .eq("id", requestId)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!owned) redirect("/client/requests");
  if (owned.status === "closed") {
    redirect(`${path}?error=${encodeURIComponent("This request was withdrawn and can no longer be changed.")}`);
  }

  const { error } = await createServiceClient()
    .from("client_requests")
    .update({
      title,
      raw_problem_description: problem,
      deadline: deadline || null,
      budget_note: budget || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", requestId)
    .eq("created_by", user.id);

  if (error) {
    redirect(`${path}?error=${encodeURIComponent("Could not save your changes. Please try again.")}`);
  }

  revalidatePath(path);
  revalidatePath("/client/requests");
  revalidatePath("/client/dashboard");
  redirect(`${path}?notice=${encodeURIComponent("Request details updated.")}`);
}

export async function withdrawRequestAction(formData: FormData) {
  const { supabase, user } = await requireRole("client");

  const requestId = z.string().uuid().safeParse(formData.get("requestId"));
  if (!requestId.success) redirect("/client/requests");
  const path = `/client/requests/${requestId.data}`;

  const { data: owned } = await supabase
    .from("client_requests")
    .select("id, status")
    .eq("id", requestId.data)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!owned) redirect("/client/requests");
  if (owned.status === "closed") {
    redirect(`${path}?notice=${encodeURIComponent("This request is already withdrawn.")}`);
  }

  const { error } = await createServiceClient()
    .from("client_requests")
    .update({ status: "closed", updated_at: new Date().toISOString() })
    .eq("id", requestId.data)
    .eq("created_by", user.id);

  if (error) {
    redirect(`${path}?error=${encodeURIComponent("Could not withdraw the request. Please try again.")}`);
  }

  revalidatePath(path);
  revalidatePath("/client/requests");
  revalidatePath("/client/dashboard");
  redirect(`${path}?notice=${encodeURIComponent("Request withdrawn.")}`);
}