import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ProjectBriefEditor } from "@/components/requests/project-brief-editor";
import { requireRole } from "@/lib/auth";
import { briefSchema } from "@/lib/briefs/schema";
import { ui } from "@/lib/ui";
import { retryRequestSetupAction } from "../../actions";

export default async function ClientProjectBriefPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { error?: string; notice?: string };
}) {
  const { supabase, user } = await requireRole("client");
  if (!z.string().uuid().safeParse(params.id).success) notFound();

  const { data: request } = await supabase
    .from("client_requests")
    .select("id, title, status")
    .eq("id", params.id)
    .eq("created_by", user.id)
    .maybeSingle();
  if (!request) notFound();

  const { data: briefRows } = await supabase
    .from("project_briefs")
    .select("version, content, source, approval_status")
    .eq("client_request_id", request.id)
    .order("version", { ascending: false })
    .limit(1);
  const latest = briefRows?.[0];
  const parsedBrief = latest ? briefSchema.safeParse(latest.content) : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <Link href={`/client/requests/${request.id}`} className="text-sm text-indigo-300 hover:text-indigo-200">
          Back to {request.title}
        </Link>
        <h1 className={`mt-2 ${ui.title}`}>Edit project brief</h1>
        <p className={ui.subtitle}>Edit the technical scope, requirements, technologies, and other matching details.</p>
      </div>

      {searchParams.error && <p role="alert" className={ui.error}>{searchParams.error}</p>}
      {searchParams.notice && <p role="status" className={ui.notice}>{searchParams.notice}</p>}

      {request.status === "closed" ? (
        <p className={`${ui.card} text-sm text-slate-300`}>This request is closed, so its brief cannot be edited.</p>
      ) : parsedBrief?.success && latest ? (
        <ProjectBriefEditor
          requestId={request.id}
          version={latest.version}
          source={latest.source}
          brief={parsedBrief.data}
        />
      ) : (
        <div className={`${ui.card} space-y-3`}>
          <p className="text-sm text-amber-200">
            {searchParams.error ?? "No valid brief is available yet. Your request is preserved; retry setup to restore its history and draft brief."}
          </p>
          <form action={retryRequestSetupAction}>
            <input type="hidden" name="requestId" value={request.id} />
            <button type="submit" className={ui.secondaryButton}>Retry request setup</button>
          </form>
        </div>
      )}
    </div>
  );
}
