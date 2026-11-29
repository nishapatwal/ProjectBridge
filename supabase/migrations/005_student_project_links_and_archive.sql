-- Additive support for student project archiving. GitHub and demo links are
-- already part of migration 004, so existing records keep their current values.
ALTER TABLE public.student_projects
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_student_projects_active_owner
  ON public.student_projects(owner_id)
  WHERE archived_at IS NULL;
