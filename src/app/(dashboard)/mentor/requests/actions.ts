"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { briefSchema } from "@/lib/briefs/schema";
import { runMatching } from "@/lib/matching/run";

const idSchema = z.string().uuid();

type MentorSession = Awaited<ReturnType<typeof requireRole>>;

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

async function loadAssignedRequest({ supabase, user }: MentorSession, requestId: string, path: string) {
  const { data: request } = await supabase
    .from("client_requests")
    .select("id, status, assigned_mentor_id")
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
    .update({ assigned_mentor_id: user.id, updated_at: new Date().toISOString() })
    .eq("id", id.data)
    .is("assigned_mentor_id", null)
    .neq("status", "closed")
    .select("id");

  if (error || !data || data.length === 0) {
    fail(path, "Could not claim this request. It may already be assigned.");
  }
  revalidatePath(path);
  revalidatePath("/mentor/requests");
  redirect(path);
}

export async function runMatchingAction(formData: FormData) {
  const session = await requireRole("mentor");
  const id = idSchema.safeParse(formData.get("requestId"));
  if (!id.success) redirect("/mentor/requests");
  const path = `/mentor/requests/${id.data}`;
  await loadAssignedRequest(session, id.data, path);

  const { data: briefRow } = await session.supabase
    .from("project_briefs")
    .select("id, content")
    .eq("client_request_id", id.data)
    .eq("approval_status", "approved")
    .order("version", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!briefRow) fail(path, "The client has not approved a brief yet.");

  const brief = briefSchema.safeParse(briefRow.content);
  if (!brief.success) fail(path, "The approved brief is not valid.");

  const result = await runMatching(id.data, briefRow.id, brief.data);
  if (result.error) fail(path, result.error);
  if (result.count === 0) fail(path, "No student projects are available to match.");

  revalidatePath(path);
  redirect(`${path}?notice=${encodeURIComponent("Matching re-run. Earlier decisions were reset.")}`);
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
  if (request.status === "needs_clarification") {
    fail(path, "This request is waiting for the client to clarify. Decide after they respond.");
  }

  const { supabase, user } = session;
  const { data: match } = await supabase
    .from("match_results")
    .select("id, classification")
    .eq("id", matchId.data)
    .eq("client_request_id", requestId.data)
    .maybeSingle();
  if (!match) fail(path, "Match not found.");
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
  const session = await requireRole("mentor");
  const parsed = returnSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const id = idSchema.safeParse(formData.get("requestId"));
    redirect(
      id.success
        ? `/mentor/requests/${id.data}?error=${encodeURIComponent(parsed.error.issues[0].message)}`
        : "/mentor/requests",
    );
  }
  const path = `/mentor/requests/${parsed.data.requestId}`;
  await loadAssignedRequest(session, parsed.data.requestId, path);

  const { data, error } = await session.supabase
    .from("client_requests")
    .update({
      status: "needs_clarification",
      mentor_note: parsed.data.note,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsed.data.requestId)
    .select("id");
  if (error || !data || data.length === 0) fail(path, "Could not return the request.");

  revalidatePath(path);
  revalidatePath("/mentor/requests");
  redirect(`/mentor/requests?notice=${encodeURIComponent("Request returned to the client.")}`);
}
