"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema, intakeSchema } from "@/lib/briefs/schema";
import { briefCandidateFromForm, stableJson } from "@/lib/briefs/form";
import { generateBrief } from "@/lib/briefs/generate";
import { runMatching } from "@/lib/matching/run";
import { createServiceClient } from "@/lib/supabase/service";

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

  const { error: versionError } = await supabase
    .from("client_request_versions")
    .insert({
      client_request_id: request.id,
      version: 1,
      created_by: user.id,
      snapshot: {
        title: intake.title,
        raw_problem_description: intake.problem,
        intake,
        deadline: intake.deadline ?? null,
        budget_note: intake.budget ?? null,
      },
    });
  if (versionError) {
    redirect(`/client/requests/${request.id}?error=${encodeURIComponent("The request was saved, but its history snapshot could not be created.")}`);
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
    .select("id, version, content, source, approval_status")
    .eq("client_request_id", requestId.data)
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!latest) redirect("/client/requests");

  const approving = formData.get("intent") === "approve";
  const changed = stableJson(parsed.data) !== stableJson(latest.content as Record<string, unknown>);

  if (!changed && !approving) {
    redirect(`${path}?notice=${encodeURIComponent("No changes to save.")}`);
  }

  // Approved versions are immutable, so a change or a first approval is always a new version row.
  const needsNewVersion = changed || (approving && latest.approval_status !== "approved");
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
      redirect(`${path}?error=${encodeURIComponent("Could not save the brief. Please reload and try again.")}`);
    }
    briefId = inserted.id;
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
      notice = "Brief approved. No student projects are available to match yet.";
    } else {
            notice = `Brief approved. ${result.count} projects were evaluated. Open the request to see your matches.`;
    }
  }

   revalidatePath(path);
  revalidatePath("/client/requests");
  revalidatePath("/client/dashboard");

  // After approving, return to the list. A saved draft stays on the page so the client can keep editing.
  redirect(approving ? `/client/requests?notice=${encodeURIComponent(notice)}` : `${path}?notice=${encodeURIComponent(notice)}`);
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
