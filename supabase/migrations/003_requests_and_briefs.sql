-- Migration: 003_requests_and_briefs.sql

-- 1. Fix role-protection trigger (previous version never blocked anything)
CREATE OR REPLACE FUNCTION public.protect_profile_role()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.role IS DISTINCT FROM OLD.role
     AND auth.uid() IS NOT NULL
     AND coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Role changes require administrative provisioning.';
  END IF;
  RETURN NEW;
END;
$$;

-- 2. Client requests
CREATE TABLE IF NOT EXISTS public.client_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES public.organizations(id) ON DELETE SET NULL,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  assigned_mentor_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  title text NOT NULL,
  raw_problem_description text NOT NULL,
  intake jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','submitted','needs_clarification','brief_approved','matched','closed')),
  deadline date,
  budget_note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_requests_creator ON public.client_requests(created_by);
CREATE INDEX IF NOT EXISTS idx_requests_mentor ON public.client_requests(assigned_mentor_id);
CREATE INDEX IF NOT EXISTS idx_requests_status ON public.client_requests(status);

-- 3. Versioned briefs
CREATE TABLE IF NOT EXISTS public.project_briefs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_request_id uuid NOT NULL REFERENCES public.client_requests(id) ON DELETE CASCADE,
  version integer NOT NULL,
  content jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('ai','demo_fallback','manual')),
  approval_status text NOT NULL DEFAULT 'draft'
    CHECK (approval_status IN ('draft','approved','returned')),
  approved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_request_id, version)
);
CREATE INDEX IF NOT EXISTS idx_briefs_request ON public.project_briefs(client_request_id);

-- 4. Approved briefs are immutable
CREATE OR REPLACE FUNCTION public.block_approved_brief_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.approval_status = 'approved' THEN
    RAISE EXCEPTION 'Approved brief versions cannot be modified or deleted.';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_block_approved_brief_changes ON public.project_briefs;
CREATE TRIGGER tr_block_approved_brief_changes
BEFORE UPDATE OR DELETE ON public.project_briefs
FOR EACH ROW EXECUTE FUNCTION public.block_approved_brief_changes();

-- 5. RLS
ALTER TABLE public.client_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_briefs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Clients read own requests"
  ON public.client_requests FOR SELECT TO authenticated
  USING (created_by = auth.uid());

CREATE POLICY "Mentors read assigned or unassigned requests"
  ON public.client_requests FOR SELECT TO authenticated
  USING (
    EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'mentor')
    AND (assigned_mentor_id = auth.uid() OR assigned_mentor_id IS NULL)
  );

CREATE POLICY "Clients create own requests"
  ON public.client_requests FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'client')
  );

CREATE POLICY "Clients update own open requests"
  ON public.client_requests FOR UPDATE TO authenticated
  USING (created_by = auth.uid() AND status IN ('draft','submitted','needs_clarification'))
  WITH CHECK (created_by = auth.uid());

CREATE POLICY "Mentors update assigned requests"
  ON public.client_requests FOR UPDATE TO authenticated
  USING (assigned_mentor_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'mentor'))
  WITH CHECK (assigned_mentor_id = auth.uid());

-- Briefs follow visibility of their request (the subquery is itself filtered by RLS)
CREATE POLICY "Briefs visible with their request"
  ON public.project_briefs FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.client_requests r WHERE r.id = client_request_id));

CREATE POLICY "Briefs insertable by request owner or assigned mentor"
  ON public.project_briefs FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id
        AND (r.created_by = auth.uid() OR r.assigned_mentor_id = auth.uid())
    )
  );

CREATE POLICY "Draft briefs updatable by request owner or assigned mentor"
  ON public.project_briefs FOR UPDATE TO authenticated
  USING (
    approval_status <> 'approved'
    AND EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id
        AND (r.created_by = auth.uid() OR r.assigned_mentor_id = auth.uid())
    )
  );