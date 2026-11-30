import { requireRole } from "@/lib/auth";
import { createRequestAction } from "../actions";

const inputClass =
  "w-full rounded-md border border-slate-800 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-indigo-500";
const labelClass = "block text-sm font-medium text-slate-200 mb-1";
const hintClass = "mt-1 text-xs text-slate-500";

export default async function NewRequestPage({ searchParams }: { searchParams: { error?: string } }) {
  await requireRole("client");
  const creationKey = crypto.randomUUID();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">New business request</h1>
        <p className="mt-1 text-sm text-slate-400">
          Describe your problem in your own words. You can answer &quot;Not sure&quot; where you don&apos;t know.
          You will review and approve the generated brief before anything is matched.
        </p>
      </div>

      {searchParams.error && (
        <p role="alert" className="rounded-md border border-red-500/30 bg-red-950/40 p-3 text-sm text-red-300">
          {searchParams.error}
        </p>
      )}

      <form action={createRequestAction} className="space-y-5 rounded-xl border border-slate-800 bg-slate-900/60 p-6">
        <input type="hidden" name="creationKey" value={creationKey} />
        <div>
          <label htmlFor="title" className={labelClass}>Problem title *</label>
          <input id="title" name="title" required minLength={5} maxLength={150} className={inputClass}
            placeholder="Reduce phishing risk for employees" />
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="organizationName" className={labelClass}>Organization name *</label>
            <input id="organizationName" name="organizationName" required maxLength={150} className={inputClass} />
          </div>
          <div>
            <label htmlFor="industry" className={labelClass}>Industry or domain</label>
            <input id="industry" name="industry" maxLength={150} className={inputClass} placeholder="Cybersecurity" />
          </div>
        </div>

        <div>
          <label htmlFor="problem" className={labelClass}>Describe the problem *</label>
          <textarea id="problem" name="problem" required minLength={20} maxLength={5000} rows={5} className={inputClass} />
          <p className={hintClass}>What is going wrong today, and who is affected?</p>
        </div>

        <div>
          <label htmlFor="desiredOutcome" className={labelClass}>Desired outcome</label>
          <textarea id="desiredOutcome" name="desiredOutcome" maxLength={2000} rows={3} className={inputClass} />
        </div>

        <div>
          <label htmlFor="usersAffected" className={labelClass}>Main users affected</label>
          <input id="usersAffected" name="usersAffected" maxLength={1000} className={inputClass} placeholder="Employees, IT staff" />
        </div>

        <div>
          <label htmlFor="successCriteria" className={labelClass}>How will you measure success?</label>
          <textarea id="successCriteria" name="successCriteria" maxLength={2000} rows={2} className={inputClass} />
          <p className={hintClass}>Write &quot;Not sure&quot; if you need help defining this.</p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="deadline" className={labelClass}>Preferred deadline</label>
            <input id="deadline" name="deadline" type="date" className={inputClass} />
            <p className={hintClass}>Leave empty if flexible. Used to check team availability.</p>
          </div>
          <div>
            <label htmlFor="budget" className={labelClass}>Budget</label>
            <input id="budget" name="budget" maxLength={200} className={inputClass} placeholder="Not sure / Needs discussion" />
          </div>
        </div>

        <div>
          <label htmlFor="technologies" className={labelClass}>Technologies you require</label>
          <input id="technologies" name="technologies" maxLength={500} className={inputClass}
            placeholder="Leave empty or write Not sure if you have no preference" />
          <p className={hintClass}>Separate with commas.</p>
        </div>

        <div>
          <label htmlFor="integrations" className={labelClass}>Systems it must connect to</label>
          <input id="integrations" name="integrations" maxLength={1000} className={inputClass} />
        </div>

        <div>
          <label htmlFor="securityNotes" className={labelClass}>Security or privacy constraints</label>
          <input id="securityNotes" name="securityNotes" maxLength={1000} className={inputClass} />
        </div>

        <div>
          <label htmlFor="intendedUse" className={labelClass}>How will the result be used?</label>
          <select id="intendedUse" name="intendedUse" defaultValue="unknown" className={inputClass}>
            <option value="unknown">Not sure</option>
            <option value="experiment">Experiment or proof of concept</option>
            <option value="pilot">Pilot with real users</option>
            <option value="production">Production use</option>
          </select>
        </div>

        <button type="submit"
          className="rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-400">
          Submit and generate brief
        </button>
      </form>
    </div>
  );
}
