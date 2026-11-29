"use server";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { splitList, studentProjectSchema, type StudentProjectInput } from "@/lib/student-projects";

const idSchema = z.string().uuid();

function buildRow(data: StudentProjectInput, formData: FormData) {
  return {
    title: data.title,
    summary: data.summary,
    domain: data.domain || null,
    technologies: splitList(data.technologies),
    capabilities: splitList(data.capabilities),
    maturity: data.maturity,
    availability: data.availability,
    available_from: data.availableFrom || null,
    completed_deliveries: data.completedDeliveries === "" ? null : Number(data.completedDeliveries),
    delivery_evidence: formData.get("deliveryEvidence") === "on",
    github_url: data.githubUrl || null,
    demo_url: data.demoUrl || null,
    github_suggested: formData.get("githubSuggested") === "1" && data.githubUrl !== "",
  };
}

function fail(path: string, message: string): never {
  redirect(`${path}?error=${encodeURIComponent(message)}`);
}

function saveError(path: string, label: string, reason: string): never {
  console.error(`${label} failed:`, reason);
  const detail = process.env.NODE_ENV !== "production" ? ` (${reason})` : "";
  return fail(path, "Could not save the project. Please try again." + detail);
}

export async function createStudentProjectAction(formData: FormData) {
  const { supabase, user } = await requireRole("student");
  const path = "/student/projects/new";

  const parsed = studentProjectSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) fail(path, parsed.error.issues.map((issue) => issue.message).join("; "));

  const row = buildRow(parsed.data, formData);
  if (row.technologies.length === 0) fail(path, "List at least one technology");

  const { error } = await supabase
    .from("student_projects")
    .insert({ owner_id: user.id, ...row, is_demo: false });
  if (error) saveError(path, "createStudentProjectAction", error.message);

  revalidatePath("/student/dashboard");
  redirect(`/student/dashboard?notice=${encodeURIComponent("Project added.")}`);
}

export async function updateStudentProjectAction(formData: FormData) {
  const { supabase, user } = await requireRole("student");

  const id = idSchema.safeParse(formData.get("projectId"));
  if (!id.success) redirect("/student/dashboard");
  const path = `/student/projects/${id.data}/edit`;

  const parsed = studentProjectSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) fail(path, parsed.error.issues.map((issue) => issue.message).join("; "));

  const row = buildRow(parsed.data, formData);
  if (row.technologies.length === 0) fail(path, "List at least one technology");

  const { data, error } = await supabase
    .from("student_projects")
    .update({ ...row, updated_at: new Date().toISOString() })
    .eq("id", id.data)
    .eq("owner_id", user.id)
    .is("archived_at", null)
    .select("id");
  if (error || !data || data.length === 0) {
    saveError(path, "updateStudentProjectAction", error?.message ?? "no row was updated");
  }

  revalidatePath("/student/dashboard");
  redirect(`/student/dashboard?notice=${encodeURIComponent("Project updated.")}`);
}

export async function archiveStudentProjectAction(formData: FormData) {
  const { supabase, user } = await requireRole("student");

  const id = idSchema.safeParse(formData.get("projectId"));
  if (!id.success) redirect("/student/dashboard");

  const { data, error } = await supabase
    .from("student_projects")
    .update({ archived_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq("id", id.data)
    .eq("owner_id", user.id)
    .select("id");
  if (error || !data || data.length === 0) {
    console.error("archiveStudentProjectAction failed:", error?.message ?? "no row was updated");
    redirect(`/student/dashboard?error=${encodeURIComponent("Could not archive the project. Please try again.")}`);
  }

  revalidatePath("/student/dashboard");
  redirect(`/student/dashboard?notice=${encodeURIComponent("Project archived. It will no longer appear in matching.")}`);
}