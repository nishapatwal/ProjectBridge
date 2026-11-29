import { ui } from "@/lib/ui";
import { GitHubSuggest } from "./github-suggest";

export interface ProjectFormValues {
  id?: string;
  title?: string;
  summary?: string;
  domain?: string | null;
  technologies?: string[] | null;
  capabilities?: string[] | null;
  maturity?: string;
  availability?: string;
  available_from?: string | null;
  completed_deliveries?: number | null;
  delivery_evidence?: boolean;
  github_url?: string | null;
  demo_url?: string | null;
  github_suggested?: boolean;
}

export function StudentProjectForm({
  action,
  project,
  error,
  submitLabel,
}: {
  action: (formData: FormData) => Promise<void>;
  project?: ProjectFormValues;
  error?: string;
  submitLabel: string;
}) {
  return (
    <>
      {error && <p role="alert" className={ui.error}>{error}</p>}

      <form action={action} className={`${ui.card} space-y-5`}>
        {project?.id && <input type="hidden" name="projectId" value={project.id} />}
        <input type="hidden" id="githubSuggested" name="githubSuggested" defaultValue={project?.github_suggested ? "1" : ""} />

        <div>
          <label htmlFor="title" className={ui.label}>Project title *</label>
          <input id="title" name="title" required minLength={3} maxLength={150}
            defaultValue={project?.title ?? ""} className={ui.input} />
        </div>

        <div>
          <label htmlFor="summary" className={ui.label}>What does it do? *</label>
          <textarea id="summary" name="summary" required minLength={10} maxLength={1000} rows={4}
            defaultValue={project?.summary ?? ""} className={ui.input} />
        </div>

        <div>
          <label htmlFor="domain" className={ui.label}>Domain</label>
          <input id="domain" name="domain" maxLength={150} defaultValue={project?.domain ?? ""}
            className={ui.input} placeholder="Cybersecurity, education, finance" />
        </div>

        <div>
          <label htmlFor="technologies" className={ui.label}>Technologies *</label>
          <input id="technologies" name="technologies" required maxLength={500}
            defaultValue={(project?.technologies ?? []).join(", ")} className={ui.input}
            placeholder="React, Node.js, PostgreSQL" />
          <p className={ui.hint}>Separate with commas. Only list what the project really uses.</p>
        </div>

        <div>
          <label htmlFor="capabilities" className={ui.label}>Key capabilities</label>
          <textarea id="capabilities" name="capabilities" maxLength={1000} rows={3}
            defaultValue={(project?.capabilities ?? []).join(", ")} className={ui.input}
            placeholder="task management, reminders, team dashboards" />
          <p className={ui.hint}>Separate with commas. Used to match against the client&apos;s problem.</p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="maturity" className={ui.label}>Current stage</label>
            <select id="maturity" name="maturity" defaultValue={project?.maturity ?? "prototype"} className={ui.input}>
              <option value="idea">Idea</option>
              <option value="prototype">Prototype</option>
              <option value="functional_mvp">Functional MVP</option>
              <option value="tested">Tested application</option>
              <option value="deployed">Deployed application</option>
            </select>
            <p className={ui.hint}>Your own assessment, not a certification.</p>
          </div>
          <div>
            <label htmlFor="availability" className={ui.label}>Availability for client work</label>
            <select id="availability" name="availability" defaultValue={project?.availability ?? "available"}
              className={ui.input}>
              <option value="available">Available</option>
              <option value="limited">Limited</option>
              <option value="unavailable">Unavailable</option>
              <option value="unknown">Not sure</option>
            </select>
          </div>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="availableFrom" className={ui.label}>Available from</label>
            <input id="availableFrom" name="availableFrom" type="date"
              defaultValue={project?.available_from ?? ""} className={ui.input} />
            <p className={ui.hint}>Leave empty if you can start now.</p>
          </div>
          <div>
            <label htmlFor="completedDeliveries" className={ui.label}>Client projects delivered</label>
            <input id="completedDeliveries" name="completedDeliveries" inputMode="numeric" maxLength={2}
              defaultValue={project?.completed_deliveries ?? ""} className={ui.input} />
            <p className={ui.hint}>Leave empty if unknown. Use 0 if none.</p>
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm text-slate-300">
          <input type="checkbox" name="deliveryEvidence" defaultChecked={project?.delivery_evidence ?? false}
            className="mt-1" />
          <span>I can show evidence of those deliveries (links, reports, or client confirmation).</span>
        </label>

        <fieldset className="space-y-4 rounded-md border border-slate-800 p-4">
          <legend className="px-1 text-sm font-medium text-slate-200">Project link * (add at least one)</legend>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="githubUrl" className={ui.label}>GitHub repository</label>
              <input id="githubUrl" name="githubUrl" maxLength={300} defaultValue={project?.github_url ?? ""}
                className={ui.input} placeholder="https://github.com/name/repository" />
            </div>
            <div>
              <label htmlFor="demoUrl" className={ui.label}>Live demo link</label>
              <input id="demoUrl" name="demoUrl" maxLength={300} defaultValue={project?.demo_url ?? ""}
                className={ui.input} placeholder="https://" />
            </div>
          </div>
          <GitHubSuggest />
          <p className={ui.hint}>
            A mentor opens these links before approving a match. A link shows that the project exists. It does not
            prove quality.
          </p>
        </fieldset>

        <button type="submit" className={ui.primaryButton}>{submitLabel}</button>
      </form>
    </>
  );
}