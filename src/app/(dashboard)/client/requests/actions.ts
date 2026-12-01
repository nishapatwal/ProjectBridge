"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema, intakeSchema } from "@/lib/briefs/schema";
import { isLatestBriefApprovedByClient, requestStatusForLatestBrief } from "@/lib/briefs/approval";
import { briefCandidateFromForm, stableJson } from "@/lib/briefs/form";
import { generateBrief } from "@/lib/briefs/generate";
import { runMatching } from "@/lib/matching/run";
import { createServiceClient } from "@/lib/supabase/service";

function messageFrom(error: z.ZodError): string {
  return error.issues.map((issue) => `${issue.path.join(".") || "form"}: ${issue.message}`).join("; ");
}

export async function createRequestAction(formData: FormData) {
  const { supabase, user } = await requireRole("client");

  const creationKey = z.string().uuid().safeParse(formData.get("creationKey"));
  if (!creationKey.success) {
    redirect(`/client/requests/new?error=${encodeURIComponent("This form expired. Reload it and submit again.")}`);
  }
  const parsed = intakeSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    redirect(`/client/requests/new?error=${encodeURIComponent(messageFrom(parsed.error))}`);
  }
  const intake = parsed.data;
  let requestIntake = intake;

  let { data: request, error } = await supabase
    .from("client_requests")
    .insert({
      creation_key: creationKey.data,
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

  if (error?.code === "23505") {
    const existing = await supabase
      .from("client_requests")
      .select("id, intake")
      .eq("creation_key", creationKey.data)
      .eq("created_by", user.id)
      .maybeSingle();
    request = existing.data;
    error = existing.error;
    const persistedIntake = existing.data ? intakeSchema.safeParse(existing.data.intake) : null;
    if (!persistedIntake?.success) {
      redirect(`/client/requests/new?error=${encodeURIComponent("The existing request could not be resumed safely. Open your request list and continue there.")}`);
    }
    requestIntake = persistedIntake.data;
  }
  if (error || !request) {
    redirect(`/client/requests/new?error=${encodeURIComponent("Could not save the request. Please try again.")}`);
  }

  const setup = await ensureInitialRequestArtifacts(supabase, request.id, user.id, requestIntake);
  if (!setup.ok) {
    redirect(`/client/requests/${request.id}?error=${encodeURIComponent(setup.error)}`);
  }

  revalidatePath("/client/requests");
  redirect(`/client/requests/${request.id}`);
}

async function ensureInitialRequestArtifacts(
  supabase: Awaited<ReturnType<typeof requireRole>>["supabase"],
  requestId: string,
  userId: string,
  intake: z.infer<typeof intakeSchema>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data: existingSnapshot, error: snapshotLookupError } = await supabase
    .from("client_request_versions")
    .select("id")
    .eq("client_request_id", requestId)
    .eq("version", 1)
    .maybeSingle();
  if (snapshotLookupError) {
    console.error("Initial request history lookup failed", { code: snapshotLookupError.code });
    return { ok: false, error: "Could not check request history. Retry setup or contact support." };
  }

  if (!existingSnapshot) {
    const { error: versionError } = await supabase
      .from("client_request_versions")
      .upsert({
        client_request_id: requestId,
        version: 1,
        created_by: userId,
        snapshot: {
          title: intake.title,
          raw_problem_description: intake.problem,
          intake,
          deadline: intake.deadline ?? null,
          budget_note: intake.budget ?? null,
        },
      }, { onConflict: "client_request_id,version", ignoreDuplicates: true });
    if (versionError) {
      console.error("Initial request history insert failed", { code: versionError.code });
      return { ok: false, error: "The request was saved, but its history snapshot could not be created. Retry setup; your request will not be duplicated." };
    }
  }

  const { data: existingBrief, error: briefLookupError } = await supabase
    .from("project_briefs")
    .select("id, version, content, approval_status")
    .eq("client_request_id", requestId)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (briefLookupError) {
    console.error("Initial brief lookup failed", { code: briefLookupError.code });
    return { ok: false, error: "Request history is ready, but the brief state could not be checked. Retry setup." };
  }

  if (existingBrief && briefSchema.safeParse(existingBrief.content).success) return { ok: true };
  if (existingBrief?.approval_status === "approved") {
    return { ok: false, error: "The stored approved brief is invalid and was preserved. Contact support before matching." };
  }
  const generated = await generateBrief(intake);
  const validatedBrief = briefSchema.safeParse(generated.brief);
  if (!validatedBrief.success) return { ok: false, error: "The brief could not be validated. Retry setup; your request has been preserved." };
  const briefWrite = await supabase.from("project_briefs").upsert({
      client_request_id: requestId,
      version: existingBrief ? existingBrief.version + 1 : 1,
      content: validatedBrief.data,
      source: generated.source,
      approval_status: "draft",
      created_by: userId,
    }, { onConflict: "client_request_id,version", ignoreDuplicates: true });

  if (briefWrite.error) {
    console.error("Initial brief write failed", { code: briefWrite.error.code });
    return { ok: false, error: "The request was saved, but its brief could not be created. Retry setup; your request will not be duplicated." };
  }
  return { ok: true };
}

export async function retryRequestSetupAction(formData: FormData) {
  const { supabase, user } = await requireRole("client");
  const requestId = z.string().uuid().safeParse(formData.get("requestId"));
  if (!requestId.success) redirect("/client/requests");
  const { data: request } = await supabase
    .from("client_requests")
    .select("id, intake, status")
    .eq("id", requestId.data)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!request) redirect("/client/requests");
  if (request.status === "closed") {
    redirect(`/client/requests/${request.id}?error=${encodeURIComponent("This request is closed and cannot be changed.")}`);
  }
  const intake = intakeSchema.safeParse(request.intake);
  if (!intake.success) redirect(`/client/requests/${request.id}?error=${encodeURIComponent("The saved request needs correction before its brief can be generated. Edit the request and retry.")}`);
  const setup = await ensureInitialRequestArtifacts(supabase, request.id, user.id, intake.data);
  if (!setup.ok) redirect(`/client/requests/${request.id}?error=${encodeURIComponent(setup.error)}`);
  revalidatePath(`/client/requests/${request.id}`);
  revalidatePath("/client/requests");
  redirect(`/client/requests/${request.id}?notice=${encodeURIComponent("Request history and brief are ready. Review the draft; it still needs your approval.")}`);
}

export async function saveBriefAction(formData: FormData) {
  const { supabase, user } = await requireRole("client");

  const requestId = z.string().uuid().safeParse(formData.get("requestId"));
  if (!requestId.success) redirect("/client/requests");
  const path = `/client/requests/${requestId.data}`;
  const editorPath = formData.get("returnTo") === "brief" ? `${path}/brief` : path;

  const { data: owned } = await supabase
    .from("client_requests")
    .select("status, assigned_mentor_id")
    .eq("id", requestId.data)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!owned) redirect("/client/requests");
  if (owned.status === "closed") {
    redirect(`${path}?error=${encodeURIComponent("This request was withdrawn and can no longer be changed.")}`);
  }

  const parsed = briefSchema.safeParse(briefCandidateFromForm(formData));
  if (!parsed.success) {
    redirect(`${editorPath}?error=${encodeURIComponent(messageFrom(parsed.error))}`);
  }

  const { data: latest } = await supabase
    .from("project_briefs")
    .select("id, version, content, source, approval_status, approved_by, approved_at")
    .eq("client_request_id", requestId.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!latest) redirect(`${editorPath}?error=${encodeURIComponent("No saved brief is available. Retry request setup first.")}`);

  const approving = formData.get("intent") === "approve";
  const changed = stableJson(parsed.data) !== stableJson(latest.content as Record<string, unknown>);
  const latestApproved = isLatestBriefApprovedByClient([latest], user.id);

  if (!changed && !approving) {
    const correctedStatus = requestStatusForLatestBrief(
      owned.status,
      latestApproved,
      Boolean(owned.assigned_mentor_id),
    );
    if (correctedStatus !== owned.status) {
      const { error } = await createServiceClient()
        .from("client_requests")
        .update({ status: correctedStatus, updated_at: new Date().toISOString() })
        .eq("id", requestId.data)
        .eq("created_by", user.id);
      if (error) redirect(`${editorPath}?error=${encodeURIComponent("The brief is still unapproved. Its request status could not be synchronized; matching remains blocked.")}`);
      revalidatePath("/mentor/requests");
      revalidatePath(`/mentor/requests/${requestId.data}`);
    }
    redirect(`${editorPath}?notice=${encodeURIComponent("No changes to save.")}`);
  }

  // Approved versions are immutable, so a change or a first approval is always a new version row.
  const needsNewVersion = changed || (approving && !latestApproved);
  let briefId = latest.id;

  if (needsNewVersion) {
    const { data: inserted, error } = await supabase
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

    if (error || !inserted) {
      redirect(`${editorPath}?error=${encodeURIComponent("Could not save the brief. Please retry.")}`);
    }
    briefId = inserted.id;
  }

  if (!approving) {
    const correctedStatus = requestStatusForLatestBrief(
      owned.status,
      false,
      Boolean(owned.assigned_mentor_id),
    );
    if (correctedStatus !== owned.status) {
      const { error } = await createServiceClient()
        .from("client_requests")
        .update({ status: correctedStatus, updated_at: new Date().toISOString() })
        .eq("id", requestId.data)
        .eq("created_by", user.id);
      if (error) redirect(`${editorPath}?error=${encodeURIComponent("The new brief draft was saved, but its request status could not be synchronized. Matching remains blocked until the latest brief is approved.")}`);
    }
  }

  let notice = "Draft saved.";
  if (approving) {
    // Ownership was checked above, so scoring and the status change can run on the server.
    const result = await runMatching(requestId.data, briefId, parsed.data);
    const matched = !result.error && result.count > 0;

    await createServiceClient()
      .from("client_requests")
      .update({ status: matched ? "matched" : "brief_approved", updated_at: new Date().toISOString() })
      .eq("id", requestId.data)
      .eq("created_by", user.id);

    if (result.error) {
      notice = "Brief approved, but matching could not run. Please try again.";
    } else if (result.count === 0) {
      notice = result.excludedCount > 0
        ? `Brief approved. Matching completed, but Gemini did not validate relevant, evidence-backed projects among ${result.excludedCount} active projects.`
        : "Brief approved. Matching completed, but no active real student projects were available.";
    } else {
      notice = `Brief approved. ${result.count} projects passed Gemini relevance and evidence validation. Open the request to see results after mentor review.${result.excludedCount > 0 ? ` ${result.excludedCount} active projects were not validated as relevant.` : ""}`;
    }
  }

  revalidatePath(path);
  revalidatePath(editorPath);
  revalidatePath("/client/requests");
  revalidatePath("/client/dashboard");
  revalidatePath("/mentor/requests");
  revalidatePath(`/mentor/requests/${requestId.data}`);

  // After approving, return to the list. A saved draft stays on the page so the client can keep editing.
  redirect(approving ? `/client/requests?notice=${encodeURIComponent(notice)}` : `${editorPath}?notice=${encodeURIComponent(notice)}`);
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

  const id = z.string().uuid().safeParse(formData.get("requestId"));
  if (!id.success) redirect("/client/requests");
  const path = `/client/requests/${id.data}`;
  const editPath = `${path}?edit=1`;

  const parsed = detailsSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    redirect(`${editPath}&error=${encodeURIComponent(messageFrom(parsed.error))}`);
  }
  const { title, problem, deadline, budget } = parsed.data;

  const { data: owned } = await supabase
    .from("client_requests")
    .select("id, status, intake")
    .eq("id", id.data)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!owned) redirect("/client/requests");
  if (owned.status === "closed") {
    redirect(`${path}?error=${encodeURIComponent("This request was withdrawn and can no longer be changed.")}`);
  }
  const { data: latestBrief } = await supabase
    .from("project_briefs")
    .select("version, content")
    .eq("client_request_id", id.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  const latestBriefParsed = latestBrief ? briefSchema.safeParse(latestBrief.content) : null;
  const resubmittedStatus = "submitted";

  const { data: updated, error } = await createServiceClient()
    .from("client_requests")
    .update({
      title,
      raw_problem_description: problem,
      deadline: deadline || null,
      budget_note: budget || null,
      status: resubmittedStatus,
      intake: {
        ...((owned.intake && typeof owned.intake === "object") ? owned.intake : {}),
        title,
        problem,
        deadline: deadline || undefined,
        budget: budget || undefined,
      },
      updated_at: new Date().toISOString(),
    })
    .eq("id", id.data)
    .eq("created_by", user.id)
    .select("id");

   if (error || !updated || updated.length === 0) {
    const reason = error?.message ?? "no row was updated";
    console.error("updateRequestDetailsAction failed:", reason);
    const detail = process.env.NODE_ENV !== "production" ? ` (${reason})` : "";
    redirect(`${editPath}&error=${encodeURIComponent("Could not save your changes. Please try again." + detail)}`);
  }

  const { data: latestVersion, error: historyError } = await supabase
    .from("client_request_versions")
    .select("version")
    .eq("client_request_id", id.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (historyError) {
    redirect(`${editPath}&error=${encodeURIComponent("Your changes were saved, but request history could not be loaded.")}`);
  }

  const currentIntake = {
    ...((owned.intake && typeof owned.intake === "object") ? owned.intake : {}),
    title,
    problem,
    deadline: deadline || undefined,
    budget: budget || undefined,
  };
  const { error: versionError } = await supabase.from("client_request_versions").insert({
    client_request_id: id.data,
    version: (latestVersion?.version ?? 0) + 1,
    created_by: user.id,
    snapshot: {
      title,
      raw_problem_description: problem,
      intake: currentIntake,
      deadline: deadline || null,
      budget_note: budget || null,
    },
  });
  if (versionError) {
    redirect(`${editPath}&error=${encodeURIComponent("Your changes were saved, but request history could not be recorded.")}`);
  }

  if (latestBrief && latestBriefParsed?.success) {
    const previousBrief = latestBriefParsed.data;
    const nextBrief = {
      ...previousBrief,
      title,
      problemSummary: problem.slice(0, 3000),
      deadline: deadline || null,
      budget: budget || null,
      timeline: deadline ? `Needed by ${deadline}` : previousBrief.timeline,
    };
    const { error: briefVersionError } = await supabase.from("project_briefs").insert({
      client_request_id: id.data,
      version: latestBrief.version + 1,
      content: nextBrief,
      source: "manual",
      approval_status: "draft",
      created_by: user.id,
    });
    if (briefVersionError) {
      redirect(`${editPath}&error=${encodeURIComponent("Your request was saved, but its new brief draft could not be created. The earlier brief remains preserved.")}`);
    }
  }

  revalidatePath(path);
  revalidatePath("/client/requests");
  revalidatePath("/client/dashboard");
  revalidatePath("/mentor/requests");
  revalidatePath(`/mentor/requests/${id.data}`);
  redirect(`/client/requests?notice=${encodeURIComponent("Request updated.")}`);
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

  const { data: closed, error } = await createServiceClient()
    .from("client_requests")
    .update({ status: "closed", updated_at: new Date().toISOString() })
    .eq("id", requestId.data)
    .eq("created_by", user.id)
    .select("id");

  if (error || !closed || closed.length === 0) {
    console.error("withdrawRequestAction failed:", error?.message ?? "no row was updated");
    redirect(`${path}?error=${encodeURIComponent("Could not withdraw the request. Please try again.")}`);
  }

  revalidatePath(path);
  revalidatePath("/client/requests");
  revalidatePath("/client/dashboard");
  redirect(`/client/requests?notice=${encodeURIComponent("Request withdrawn.")}`);
}
