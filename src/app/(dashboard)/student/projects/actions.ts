"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireRole } from "@/lib/auth";

function splitList(value: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const raw of value.split(/[\n,;]+/)) {
    const item = raw.trim();
    if (item && !seen.has(item.toLowerCase())) {
      seen.add(item.toLowerCase());
      items.push(item);
    }
  }
  return items;
}

const optionalLink = (pattern: RegExp, message: string) =>
  z.string().trim().max(300).refine((value) => value === "" || pattern.test(value), message);

const projectSchema = z.object({
  title: z.string().trim().min(3, "Title needs at least 3 characters").max(150),
  summary: z.string().trim().min(10, "Summary needs at least 10 characters").max(1000),
  domain: z.string().trim().max(150),
  technologies: z.string().trim().min(1, "List at least one technology").max(500),
  capabilities: z.string().trim().max(1000),
  maturity: z.enum(["idea", "prototype", "functional_mvp", "tested", "deployed"]),
  availability: z.enum(["available", "limited", "unavailable", "unknown"]),
  availableFrom: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date").or(z.literal("")),
  completedDeliveries: z.string().trim().regex(/^\d{1,2}$/, "Use a whole number").or(z.literal("")),
  githubUrl: optionalLink(
    /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/,
    "Use a link like https://github.com/name/repository",
  ),
  demoUrl: optionalLink(/^https?:\/\/\S+$/, "Use a full link starting with http:// or https://"),
});

export async function createStudentProjectAction(formData: FormData) {
  const { supabase, user } = await requireRole("student");

  const parsed = projectSchema.safeParse(Object.fromEntries(formData.entries()));
  if (!parsed.success) {
    const message = parsed.error.issues.map((issue) => issue.message).join("; ");
    redirect(`/student/projects/new?error=${encodeURIComponent(message)}`);
  }
  const data = parsed.data;

  const technologies = splitList(data.technologies);
  if (technologies.length === 0) {
    redirect(`/student/projects/new?error=${encodeURIComponent("List at least one technology")}`);
  }

  const { error } = await supabase.from("student_projects").insert({
    owner_id: user.id,
    title: data.title,
    summary: data.summary,
    domain: data.domain || null,
    technologies,
    capabilities: splitList(data.capabilities),
    maturity: data.maturity,
    availability: data.availability,
    available_from: data.availableFrom || null,
    completed_deliveries: data.completedDeliveries === "" ? null : Number(data.completedDeliveries),
    delivery_evidence: formData.get("deliveryEvidence") === "on",
    github_url: data.githubUrl || null,
    demo_url: data.demoUrl || null,
    is_demo: false,
  });

  if (error) {
    console.error("createStudentProjectAction failed:", error.message);
    const detail = process.env.NODE_ENV !== "production" ? ` (${error.message})` : "";
    redirect(`/student/projects/new?error=${encodeURIComponent("Could not save the project. Please try again." + detail)}`);
  }

  revalidatePath("/student/dashboard");
  redirect(`/student/dashboard?notice=${encodeURIComponent("Project added.")}`);
}