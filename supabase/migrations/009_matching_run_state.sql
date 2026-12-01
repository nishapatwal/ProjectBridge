-- Track completion for the exact approved brief, including a completed run with
-- zero relevant candidates. This keeps clients from inferring readiness from
-- the request's broader workflow status.
ALTER TABLE public.client_requests
  ADD COLUMN IF NOT EXISTS matching_brief_id uuid REFERENCES public.project_briefs(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS matching_completed_at timestamptz;
