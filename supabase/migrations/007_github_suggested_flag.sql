ALTER TABLE public.student_projects
  ADD COLUMN IF NOT EXISTS github_suggested boolean NOT NULL DEFAULT false;
