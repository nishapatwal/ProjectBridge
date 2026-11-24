import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { requireRole } from "@/lib/auth";
import { ui } from "@/lib/ui";
import { StudentProjectForm } from "@/components/student/project-form";
import { archiveStudentProjectAction, updateStudentProjectAction } from "../../actions";

export default async function EditStudentProjectPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { error?: string };
}) {
  const { supabase, user } = await requireRole("student");
  if (!z.string().uuid().safeParse(params.id).success) notFound();

  const { data: project } = await supabase
    .from("student_projects")
    .select("*")
    .eq("id", params.id)
    .eq("owner_id", user.id)
    .is("archived_at", null)
    .maybeSingle();
  if (!project) notFound();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href="/student/dashboard" className="text-sm text-indigo-300 hover:text-indigo-200">
          Back to my projects
        </Link>
        <h1 className={`mt-2 ${ui.title}`}>Edit project</h1>
        <p className={ui.subtitle}>
          Changes apply to future matching. Existing results update the next time a client re-runs matching.
        </p>
      </div>

      <StudentProjectForm
        action={updateStudentProjectAction}
        project={project}
        error={searchParams.error}
        submitLabel="Save changes"
      />

      <details className={ui.card}>
        <summary className="cursor-pointer text-sm text-red-300">Archive this project</summary>
        <form action={archiveStudentProjectAction} className="mt-4 space-y-3">
          <input type="hidden" name="projectId" value={project.id} />
          <p className="text-sm text-slate-400">
            Archiving removes this project from your list and from future matching. Use it when you can no longer take
            on client work with it.
          </p>
          <button type="submit" className={ui.dangerButton}>Yes, archive this project</button>
        </form>
      </details>
    </div>
  );
}
