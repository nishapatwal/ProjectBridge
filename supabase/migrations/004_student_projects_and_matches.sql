-- Migration: 004_student_projects_and_matches.sql

-- 1. Let a mentor claim an unassigned request
CREATE POLICY "Mentors claim unassigned requests"
  ON public.client_requests FOR UPDATE TO authenticated
  USING (
    assigned_mentor_id IS NULL
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'mentor')
  )
  WITH CHECK (assigned_mentor_id = auth.uid());

-- 2. Student portfolio projects (what gets matched)
CREATE TABLE IF NOT EXISTS public.student_projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  team_id uuid REFERENCES public.teams(id) ON DELETE SET NULL,
  title text NOT NULL,
  summary text NOT NULL,
  domain text,
  technologies text[] NOT NULL DEFAULT '{}',
  capabilities text[] NOT NULL DEFAULT '{}',
  maturity text NOT NULL DEFAULT 'idea'
    CHECK (maturity IN ('idea','prototype','functional_mvp','tested','deployed')),
  availability text NOT NULL DEFAULT 'unknown'
    CHECK (availability IN ('available','limited','unavailable','unknown')),
  available_from date,
  completed_deliveries integer CHECK (completed_deliveries >= 0),
  delivery_evidence boolean NOT NULL DEFAULT false,
  github_url text,
  demo_url text,
  is_demo boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_student_projects_owner ON public.student_projects(owner_id);

ALTER TABLE public.student_projects ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Owners and mentors read student projects"
  ON public.student_projects FOR SELECT TO authenticated
  USING (
    owner_id = auth.uid()
    OR EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'mentor')
  );

CREATE POLICY "Students create own projects"
  ON public.student_projects FOR INSERT TO authenticated
  WITH CHECK (
    owner_id = auth.uid() AND is_demo = false
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'student')
  );

CREATE POLICY "Students update own projects"
  ON public.student_projects FOR UPDATE TO authenticated
  USING (owner_id = auth.uid())
  WITH CHECK (owner_id = auth.uid() AND is_demo = false);

-- 3. Stored match results
CREATE TABLE IF NOT EXISTS public.match_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_request_id uuid NOT NULL REFERENCES public.client_requests(id) ON DELETE CASCADE,
  student_project_id uuid NOT NULL REFERENCES public.student_projects(id) ON DELETE CASCADE,
  brief_id uuid REFERENCES public.project_briefs(id) ON DELETE SET NULL,
  score numeric(5,1) NOT NULL,
  classification text NOT NULL,
  criterion_scores jsonb NOT NULL,
  strengths jsonb NOT NULL DEFAULT '[]'::jsonb,
  gaps jsonb NOT NULL DEFAULT '[]'::jsonb,
  unknowns jsonb NOT NULL DEFAULT '[]'::jsonb,
  critical_flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  completeness numeric(4,3) NOT NULL,
  scoring_version text NOT NULL,
  mentor_status text NOT NULL DEFAULT 'pending'
    CHECK (mentor_status IN ('pending','approved','rejected')),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_request_id, student_project_id)
);

ALTER TABLE public.match_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Mentors read matches for visible requests"
  ON public.match_results FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'mentor')
    AND EXISTS (SELECT 1 FROM public.client_requests r WHERE r.id = client_request_id)
  );

CREATE POLICY "Clients read approved matches for own requests"
  ON public.match_results FOR SELECT TO authenticated
  USING (
    mentor_status = 'approved'
    AND EXISTS (SELECT 1 FROM public.client_requests r
                WHERE r.id = client_request_id AND r.created_by = auth.uid())
  );

CREATE POLICY "Assigned mentors write matches"
  ON public.match_results FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (SELECT 1 FROM public.client_requests r
            WHERE r.id = client_request_id AND r.assigned_mentor_id = auth.uid())
  );

CREATE POLICY "Assigned mentors update matches"
  ON public.match_results FOR UPDATE TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.client_requests r
            WHERE r.id = client_request_id AND r.assigned_mentor_id = auth.uid())
  );

-- 4. Demo portfolio data (fictional, flagged is_demo = true, owned by nobody)
INSERT INTO public.student_projects
  (title, summary, domain, technologies, capabilities, maturity, availability,
   available_from, completed_deliveries, delivery_evidence, is_demo)
SELECT v.* FROM (VALUES
  ('PhishGuard URL Classifier',
   'Machine-learning classifier that scores URLs for phishing risk.',
   'Cybersecurity',
   ARRAY['Python','scikit-learn','Flask','PostgreSQL'],
   ARRAY['phishing url detection','machine learning classification','risk scoring'],
   'functional_mvp', 'available', NULL::date, 1, true, true),
  ('SafeClick Awareness Trainer',
   'Security awareness training platform with phishing simulations and progress tracking.',
   'Cybersecurity',
   ARRAY['TypeScript','Next.js','PostgreSQL','Docker'],
   ARRAY['employee security training','phishing simulation','progress tracking'],
   'tested', 'limited', NULL::date, 2, true, true),
  ('MailRisk Reporter Dashboard',
   'Dashboard where employees report suspicious emails and analysts triage them.',
   'Cybersecurity',
   ARRAY['React','Node.js','PostgreSQL'],
   ARRAY['email risk reporting','dashboard analytics','phishing report triage'],
   'prototype', 'available', NULL::date, NULL::integer, false, true),
  ('CampusCarbon Tracker',
   'Carbon footprint calculator for campus energy and travel data.',
   'Climate and ESG',
   ARRAY['Python','FastAPI','PostgreSQL'],
   ARRAY['emissions calculation','reporting'],
   'prototype', 'available', NULL::date, 0, false, true),
  ('LedgerMatch Reconciler',
   'Matches purchase orders against bank transactions and flags discrepancies.',
   'FinTech',
   ARRAY['Python','FastAPI','Pandas'],
   ARRAY['invoice reconciliation','discrepancy flagging'],
   'functional_mvp', 'unavailable', NULL::date, 1, true, true),
  ('RouteWise Planner',
   'Delivery route planning prototype for small logistics firms.',
   'Logistics',
   ARRAY['Go','PostgreSQL'],
   ARRAY['route optimisation'],
   'idea', 'available', DATE '2027-03-01', 0, false, true)
) AS v(title, summary, domain, technologies, capabilities, maturity, availability,
       available_from, completed_deliveries, delivery_evidence, is_demo)
WHERE NOT EXISTS (SELECT 1 FROM public.student_projects s WHERE s.title = v.title);