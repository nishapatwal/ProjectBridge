import { requireRole } from "@/lib/auth";
import { ui } from "@/lib/ui";
import { StudentProjectForm } from "@/components/student/project-form";
import { createStudentProjectAction } from "../actions";

export default async function NewStudentProjectPage({
  searchParams,
}: {
  searchParams: { error?: string };
}) {
  await requireRole("student");

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className={ui.title}>Add a project</h1>
        <p className={ui.subtitle}>
          Everything here is self-reported. Clients and mentors see it as unverified unless evidence is attached.
        </p>
      </div>
      <StudentProjectForm action={createStudentProjectAction} error={searchParams.error} submitLabel="Save project" />
    </div>
  );
}