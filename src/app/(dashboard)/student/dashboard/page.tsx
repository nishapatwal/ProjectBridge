import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/service";
import { ui } from "@/lib/ui";

const MATURITY_LABELS: Record<string, string> = {
  idea: "Idea",
  prototype: "Prototype",
  functional_mvp: "Functional MVP",
  tested: "Tested",
  deployed: "Deployed",
};

const AVAILABILITY_LABELS: Record<string, string> = {
  available: "Available for client work",
  limited: "Limited availability",
  unavailable: "Not available",
  unknown: "Availability not declared",
};

const isWebLink = (value: string | null) => Boolean(value && /^https?:\/\//.test(value));

export default async function StudentDashboardPage({
  searchParams,
}: {
  searchParams: { error?: string; notice?: string };
}) {
  const { supabase, user, profile } = await requireRole("student");

  const { data: projects, error } = await supabase
    .from("student_projects")
    .select("id, title, summary, domain, technologies, maturity, availability, github_url, demo_url, github_suggested, created_at")
    .eq("owner_id", user.id)
    .is("archived_at", null)
    .order("created_at", { ascending: false });

  const projectIds = (projects ?? []).map((project) => project.id);
  const { data: approvedMatches } = projectIds.length
    ? await createServiceClient()
      .from("match_results")
      .select("student_project_id, brief_id, client_request:client_requests!inner(id, title, status, matching_brief_id, matching_completed_at)")
      .in("student_project_id", projectIds)
      .eq("mentor_status", "approved")
    : { data: [] };
  const matchesByProject = new Map<string, Array<{ id: string; title: string }>>();
  for (const match of approvedMatches ?? []) {
    const request = Array.isArray(match.client_request) ? match.client_request[0] : match.client_request;
    if (!request || request.status !== "matched" || !request.matching_completed_at || request.matching_brief_id !== match.brief_id) continue;
    const current = matchesByProject.get(match.student_project_id) ?? [];
    current.push({ id: request.id, title: request.title });
    matchesByProject.set(match.student_project_id, current);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={ui.title}>Welcome, {profile.full_name}</h1>
          <p className={ui.subtitle}>Projects you add here can be matched to client requests.</p>
        </div>
        <Link href="/student/projects/new" className={ui.primaryButton}>Add project</Link>
      </div>

      {searchParams.error && <p role="alert" className={ui.error}>{searchParams.error}</p>}
      {searchParams.notice && <p role="status" className={ui.notice}>{searchParams.notice}</p>}
      {error && <p role="alert" className={ui.error}>Could not load your projects. Please refresh the page.</p>}

      {!error && (!projects || projects.length === 0) && (
        <div className="rounded-xl border border-dashed border-slate-700 p-10 text-center">
          <p className="text-slate-300">You have not added a project yet.</p>
          <p className="mt-1 text-sm text-slate-500">
            Add one with its technologies and a GitHub or live demo link so clients can find it.
          </p>
          <Link href="/student/projects/new" className="mt-4 inline-block text-sm text-indigo-400 hover:text-indigo-300">
            Add your first project
          </Link>
        </div>
      )}

      <ul className="space-y-4">
        {(projects ?? []).map((project) => {
          const hasLink = isWebLink(project.github_url) || isWebLink(project.demo_url);
          return (
            <li key={project.id} className={`${ui.card} space-y-3`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <h2 className="text-lg font-semibold text-white">{project.title}</h2>
                <div className="flex items-center gap-3">
                  <span className={ui.badge}>{MATURITY_LABELS[project.maturity] ?? project.maturity}</span>
                  <Link href={`/student/projects/${project.id}/edit`} className="text-sm text-indigo-300 hover:text-indigo-200">
                    Edit
                  </Link>
                </div>
              </div>
              <p className="text-sm text-slate-300">{project.summary}</p>
              {matchesByProject.has(project.id) && (
                <div className="rounded-md border border-emerald-500/20 bg-emerald-950/20 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">Matched to client requests</p>
                  <ul className="mt-1 space-y-1 text-sm text-slate-300">
                    {matchesByProject.get(project.id)?.map((request) => (
                      <li key={request.id}>{request.title} · mentor approved</li>
                    ))}
                  </ul>
                </div>
              )}
              <div className="flex flex-wrap gap-1.5">
                {(project.technologies ?? []).map((tech: string) => (
                  <span key={tech} className="rounded border border-slate-800 bg-slate-950 px-2 py-0.5 text-xs text-slate-300">
                    {tech}
                  </span>
                ))}
              </div>
              <p className="text-xs text-slate-500">
                {project.domain ? `${project.domain} · ` : ""}
                {AVAILABILITY_LABELS[project.availability] ?? project.availability}
              </p>
              {project.github_suggested && (
                <p className="text-xs text-slate-500">
                  Technologies and capabilities were suggested from GitHub and are unverified.
                </p>
              )}
              {hasLink ? (
                <div className="flex flex-wrap gap-4 text-sm">
                  {isWebLink(project.github_url) && (
                    <a href={project.github_url} target="_blank" rel="noopener noreferrer"
                      className="text-indigo-400 hover:text-indigo-300">
                      GitHub repository
                    </a>
                  )}
                  {isWebLink(project.demo_url) && (
                    <a href={project.demo_url} target="_blank" rel="noopener noreferrer"
                      className="text-indigo-400 hover:text-indigo-300">
                      Live demo
                    </a>
                  )}
                </div>
              ) : (
                <p className="text-sm text-amber-300">
                  No link yet. Edit this project and add a GitHub or live demo link so it can be reviewed.
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
