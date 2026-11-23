import { requireRole } from "@/lib/auth";
import { ui } from "@/lib/ui";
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

      {searchParams.error && <p role="alert" className={ui.error}>{searchParams.error}</p>}

      <form action={createStudentProjectAction} className={`${ui.card} space-y-5`}>
        <div>
          <label htmlFor="title" className={ui.label}>Project title *</label>
          <input id="title" name="title" required minLength={3} maxLength={150} className={ui.input} />
        </div>

        <div>
          <label htmlFor="summary" className={ui.label}>What does it do? *</label>
          <textarea id="summary" name="summary" required minLength={10} maxLength={1000} rows={4} className={ui.input} />
        </div>

        <div>
          <label htmlFor="domain" className={ui.label}>Domain</label>
          <input id="domain" name="domain" maxLength={150} className={ui.input}
            placeholder="Cybersecurity, education, finance" />
        </div>

        <div>
          <label htmlFor="technologies" className={ui.label}>Technologies *</label>
          <input id="technologies" name="technologies" required maxLength={500} className={ui.input}
            placeholder="React, Node.js, PostgreSQL" />
          <p className={ui.hint}>Separate with commas. Only list what the project really uses.</p>
        </div>

        <div>
          <label htmlFor="capabilities" className={ui.label}>Key capabilities</label>
          <textarea id="capabilities" name="capabilities" maxLength={1000} rows={3} className={ui.input}
            placeholder="task management, reminders, team dashboards" />
          <p className={ui.hint}>Separate with commas. Used to match against the client&apos;s problem.</p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="maturity" className={ui.label}>Current stage</label>
            <select id="maturity" name="maturity" defaultValue="prototype" className={ui.input}>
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
            <select id="availability" name="availability" defaultValue="available" className={ui.input}>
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
            <input id="availableFrom" name="availableFrom" type="date" className={ui.input} />
            <p className={ui.hint}>Leave empty if you can start now.</p>
          </div>
          <div>
            <label htmlFor="completedDeliveries" className={ui.label}>Client projects delivered</label>
            <input id="completedDeliveries" name="completedDeliveries" inputMode="numeric" maxLength={2}
              className={ui.input} />
            <p className={ui.hint}>Leave empty if unknown. Use 0 if none.</p>
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm text-slate-300">
          <input type="checkbox" name="deliveryEvidence" className="mt-1" />
          <span>I can show evidence of those deliveries (links, reports, or client confirmation).</span>
        </label>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="githubUrl" className={ui.label}>GitHub repository</label>
            <input id="githubUrl" name="githubUrl" maxLength={300} className={ui.input}
              placeholder="https://github.com/name/repository" />
          </div>
          <div>
            <label htmlFor="demoUrl" className={ui.label}>Live demo link</label>
            <input id="demoUrl" name="demoUrl" maxLength={300} className={ui.input} placeholder="https://" />
          </div>
        </div>

        <button type="submit" className={ui.primaryButton}>Save project</button>
      </form>
    </div>
  );
}