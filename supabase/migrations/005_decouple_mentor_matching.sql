-- Migration: 005_decouple_mentor_matching.sql
-- Decouple matching from mentor gates into a two-role architecture (Client & Student)

-- 1. Allow authenticated clients to read student portfolio projects for matching
DROP POLICY IF EXISTS "Owners and mentors read student projects" ON public.student_projects;
DROP POLICY IF EXISTS "Authenticated users read student projects" ON public.student_projects;

CREATE POLICY "Authenticated users read student projects"
  ON public.student_projects FOR SELECT TO authenticated
  USING (true);

-- 2. Update match_results policies so clients can directly view and persist their matches
DROP POLICY IF EXISTS "Clients read approved matches for own requests" ON public.match_results;
DROP POLICY IF EXISTS "Clients read matches for own requests" ON public.match_results;

CREATE POLICY "Clients read matches for own requests"
  ON public.match_results FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Clients write matches for own requests" ON public.match_results;
CREATE POLICY "Clients write matches for own requests"
  ON public.match_results FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Clients update matches for own requests" ON public.match_results;
CREATE POLICY "Clients update matches for own requests"
  ON public.match_results FOR UPDATE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.created_by = auth.uid()
    )
  );
