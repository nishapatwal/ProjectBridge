-- Extend request state without removing any existing states or records.
ALTER TABLE public.client_requests
  ADD COLUMN IF NOT EXISTS mentor_note text;

ALTER TABLE public.client_requests
  DROP CONSTRAINT IF EXISTS client_requests_status_check;

ALTER TABLE public.client_requests
  ADD CONSTRAINT client_requests_status_check
  CHECK (status IN (
    'draft', 'submitted', 'under_review', 'needs_clarification',
    'revision_requested', 'brief_approved', 'matched', 'approved',
    'rejected', 'closed'
  ));

-- Immutable snapshots retain the client submission as it changes over time.
CREATE TABLE IF NOT EXISTS public.client_request_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_request_id uuid NOT NULL REFERENCES public.client_requests(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  snapshot jsonb NOT NULL,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (client_request_id, version)
);

INSERT INTO public.client_request_versions (client_request_id, version, snapshot, created_by)
SELECT r.id, 1,
  jsonb_build_object(
    'title', r.title,
    'raw_problem_description', r.raw_problem_description,
    'intake', r.intake,
    'deadline', r.deadline,
    'budget_note', r.budget_note
  ),
  r.created_by
FROM public.client_requests r
WHERE NOT EXISTS (
  SELECT 1 FROM public.client_request_versions v WHERE v.client_request_id = r.id
);

ALTER TABLE public.client_request_versions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Request versions visible to owner and mentors"
  ON public.client_request_versions FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id
        AND (
          r.created_by = auth.uid()
          OR EXISTS (
            SELECT 1 FROM public.profiles p
            WHERE p.id = auth.uid() AND p.role = 'mentor'
          )
        )
    )
  );

CREATE POLICY "Clients append snapshots to their own requests"
  ON public.client_request_versions FOR INSERT TO authenticated
  WITH CHECK (
    created_by = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'client'
    )
    AND EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.created_by = auth.uid()
    )
  );

-- Append-only events store mentor analysis and decisions. AI analysis is not
-- visible to clients; decision and feedback events are visible to the owner.
CREATE TABLE IF NOT EXISTS public.mentor_request_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_request_id uuid NOT NULL REFERENCES public.client_requests(id) ON DELETE CASCADE,
  mentor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  event_type text NOT NULL CHECK (event_type IN (
    'analysis', 'claimed', 'approved', 'rejected', 'revision_requested', 'feedback'
  )),
  feedback text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mentor_request_reviews_request_time
  ON public.mentor_request_reviews(client_request_id, created_at DESC);

ALTER TABLE public.mentor_request_reviews ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Assigned mentors read request reviews"
  ON public.mentor_request_reviews FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'mentor'
    )
    AND EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.assigned_mentor_id = auth.uid()
    )
  );

CREATE POLICY "Clients read decisions for their requests"
  ON public.mentor_request_reviews FOR SELECT TO authenticated
  USING (
    event_type IN ('approved', 'rejected', 'revision_requested', 'feedback')
    AND EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.created_by = auth.uid()
    )
  );

CREATE POLICY "Assigned mentors append request reviews"
  ON public.mentor_request_reviews FOR INSERT TO authenticated
  WITH CHECK (
    mentor_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = auth.uid() AND p.role = 'mentor'
    )
    AND EXISTS (
      SELECT 1 FROM public.client_requests r
      WHERE r.id = client_request_id AND r.assigned_mentor_id = auth.uid()
    )
  );

CREATE OR REPLACE FUNCTION public.guard_mentor_request_review_insert()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_status text;
  v_assigned_mentor uuid;
  v_role text;
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();
  SELECT status, assigned_mentor_id INTO v_status, v_assigned_mentor
  FROM public.client_requests WHERE id = NEW.client_request_id;

  IF v_role <> 'mentor'
    OR NEW.mentor_id IS DISTINCT FROM auth.uid()
    OR v_assigned_mentor IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Only the assigned mentor can append request review history.';
  END IF;

  IF NEW.event_type = 'claimed' AND v_status <> 'under_review' THEN
    RAISE EXCEPTION 'Claim history requires an under-review request.';
  END IF;
  IF NEW.event_type IN ('approved', 'rejected', 'revision_requested')
    AND v_status IS DISTINCT FROM NEW.event_type THEN
    RAISE EXCEPTION 'Decision history must match the saved request status.';
  END IF;
  IF NEW.event_type IN ('rejected', 'revision_requested', 'feedback')
    AND length(trim(coalesce(NEW.feedback, ''))) < 10 THEN
    RAISE EXCEPTION 'Mentor feedback must include a useful explanation.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER tr_guard_mentor_request_review_insert
BEFORE INSERT ON public.mentor_request_reviews
FOR EACH ROW EXECUTE FUNCTION public.guard_mentor_request_review_insert();

-- A small in-app notification table is sufficient for this workflow and keeps
-- delivery scoped to the authenticated owner. External email can be added later.
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  client_request_id uuid REFERENCES public.client_requests(id) ON DELETE CASCADE,
  title text NOT NULL,
  body text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_time
  ON public.notifications(user_id, created_at DESC);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read their notifications"
  ON public.notifications FOR SELECT TO authenticated
  USING (user_id = auth.uid());

CREATE POLICY "Users mark their notifications read"
  ON public.notifications FOR UPDATE TO authenticated
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

CREATE OR REPLACE FUNCTION public.guard_notification_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.client_request_id IS DISTINCT FROM OLD.client_request_id
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.body IS DISTINCT FROM OLD.body
    OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Users can only mark their own notification as read.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tr_guard_notification_update
BEFORE UPDATE ON public.notifications
FOR EACH ROW EXECUTE FUNCTION public.guard_notification_update();

-- Narrow the allowed authenticated request updates; service-role actions retain
-- the existing client edit and withdrawal behavior.
CREATE OR REPLACE FUNCTION public.guard_client_request_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_role text;
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT role INTO v_role FROM public.profiles WHERE id = auth.uid();

  IF v_role = 'client' THEN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.assigned_mentor_id IS DISTINCT FROM OLD.assigned_mentor_id
      OR NEW.status IS DISTINCT FROM OLD.status
      OR NEW.mentor_note IS DISTINCT FROM OLD.mentor_note
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Clients cannot change request ownership or review state.';
    END IF;
    RETURN NEW;
  END IF;

  IF v_role = 'mentor' THEN
    IF NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.organization_id IS DISTINCT FROM OLD.organization_id
      OR NEW.title IS DISTINCT FROM OLD.title
      OR NEW.raw_problem_description IS DISTINCT FROM OLD.raw_problem_description
      OR NEW.intake IS DISTINCT FROM OLD.intake
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.budget_note IS DISTINCT FROM OLD.budget_note
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Mentors cannot change client-submitted request details.';
    END IF;

    IF OLD.assigned_mentor_id IS NULL THEN
      IF NEW.assigned_mentor_id IS DISTINCT FROM auth.uid()
        OR NEW.status NOT IN (OLD.status, 'under_review')
        OR NEW.mentor_note IS DISTINCT FROM OLD.mentor_note THEN
        RAISE EXCEPTION 'A mentor can only claim an unassigned request.';
      END IF;
      IF NEW.status = 'under_review'
        AND OLD.status NOT IN ('submitted', 'brief_approved', 'matched') THEN
        RAISE EXCEPTION 'This request is not eligible for a mentor claim.';
      END IF;
    ELSIF OLD.assigned_mentor_id = auth.uid() THEN
      IF OLD.status IN ('approved', 'rejected', 'revision_requested')
        AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'A client must submit a new request version before a decision can change.';
      END IF;
      IF NEW.assigned_mentor_id IS DISTINCT FROM OLD.assigned_mentor_id
        OR NEW.status NOT IN (
          OLD.status, 'under_review', 'needs_clarification',
          'revision_requested', 'brief_approved', 'matched', 'approved', 'rejected'
        ) THEN
        RAISE EXCEPTION 'Invalid mentor request state transition.';
      END IF;
    ELSE
      RAISE EXCEPTION 'Only the assigned mentor can update this request.';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Only clients and assigned mentors can update requests.';
END;
$$;

DROP TRIGGER IF EXISTS tr_guard_client_request_update ON public.client_requests;
CREATE TRIGGER tr_guard_client_request_update
BEFORE UPDATE ON public.client_requests
FOR EACH ROW EXECUTE FUNCTION public.guard_client_request_update();

-- Match rows are created by the server-side matching service. Mentors may only
-- change a decision, not scores or evidence; critical-gap matches stay blocked.
DROP POLICY IF EXISTS "Assigned mentors write matches" ON public.match_results;
CREATE OR REPLACE FUNCTION public.guard_match_decision_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' OR auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    JOIN public.client_requests r ON r.assigned_mentor_id = p.id
    WHERE p.id = auth.uid() AND p.role = 'mentor'
      AND r.id = OLD.client_request_id
  ) THEN
    RAISE EXCEPTION 'Only the assigned mentor can decide this match.';
  END IF;

  IF NEW.client_request_id IS DISTINCT FROM OLD.client_request_id
    OR NEW.student_project_id IS DISTINCT FROM OLD.student_project_id
    OR NEW.brief_id IS DISTINCT FROM OLD.brief_id
    OR NEW.score IS DISTINCT FROM OLD.score
    OR NEW.classification IS DISTINCT FROM OLD.classification
    OR NEW.criterion_scores IS DISTINCT FROM OLD.criterion_scores
    OR NEW.strengths IS DISTINCT FROM OLD.strengths
    OR NEW.gaps IS DISTINCT FROM OLD.gaps
    OR NEW.unknowns IS DISTINCT FROM OLD.unknowns
    OR NEW.critical_flags IS DISTINCT FROM OLD.critical_flags
    OR NEW.completeness IS DISTINCT FROM OLD.completeness
    OR NEW.scoring_version IS DISTINCT FROM OLD.scoring_version
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.mentor_status NOT IN ('approved', 'rejected')
    OR OLD.mentor_status <> 'pending'
    OR NEW.decided_by IS DISTINCT FROM auth.uid()
    OR NEW.decided_at IS NULL
    OR (NEW.mentor_status = 'approved' AND OLD.classification = 'critical_gap') THEN
    RAISE EXCEPTION 'Invalid mentor match decision.';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tr_guard_match_decision_update ON public.match_results;
CREATE TRIGGER tr_guard_match_decision_update
BEFORE UPDATE ON public.match_results
FOR EACH ROW EXECUTE FUNCTION public.guard_match_decision_update();

-- Save the request state, immutable review event, and client notification as
-- one transaction so partial decisions cannot be shown as complete.
CREATE OR REPLACE FUNCTION public.record_mentor_decision(
  p_request_id uuid,
  p_decision text,
  p_feedback text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_request public.client_requests%ROWTYPE;
  v_feedback text := nullif(trim(coalesce(p_feedback, '')), '');
  v_next_status text;
  v_title text;
  v_body text;
BEGIN
  IF auth.uid() IS NULL OR coalesce(auth.role(), '') <> 'authenticated' THEN
    RAISE EXCEPTION 'Authenticated mentor access is required.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = auth.uid() AND p.role = 'mentor'
  ) THEN
    RAISE EXCEPTION 'Mentor role is required to record a decision.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected', 'revision_requested', 'feedback') THEN
    RAISE EXCEPTION 'Invalid mentor decision.';
  END IF;
  IF p_decision <> 'approved' AND length(coalesce(v_feedback, '')) < 10 THEN
    RAISE EXCEPTION 'Mentor feedback must include at least 10 characters.';
  END IF;

  SELECT * INTO v_request
  FROM public.client_requests
  WHERE id = p_request_id AND assigned_mentor_id = auth.uid()
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only the assigned mentor can decide this request.';
  END IF;
  IF v_request.status = 'closed' THEN
    RAISE EXCEPTION 'The client withdrew this request.';
  END IF;
  IF v_request.status IN ('approved', 'rejected', 'revision_requested')
    AND p_decision <> 'feedback' THEN
    RAISE EXCEPTION 'The client must submit an updated request before a new decision.';
  END IF;

  v_next_status := CASE WHEN p_decision = 'feedback' THEN v_request.status ELSE p_decision END;
  UPDATE public.client_requests
  SET status = v_next_status,
      mentor_note = v_feedback,
      updated_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.mentor_request_reviews (
    client_request_id, mentor_id, event_type, feedback, payload
  ) VALUES (
    p_request_id, auth.uid(), p_decision, v_feedback, '{}'::jsonb
  );

  v_title := CASE p_decision
    WHEN 'approved' THEN 'Request approved'
    WHEN 'rejected' THEN 'Request not approved'
    WHEN 'revision_requested' THEN 'Changes requested'
    ELSE 'Mentor feedback'
  END;
  v_body := CASE p_decision
    WHEN 'approved' THEN 'Your project request was approved by its mentor.'
    WHEN 'rejected' THEN 'Your project request was not approved. Review the mentor feedback for details.'
    WHEN 'revision_requested' THEN 'Your mentor requested changes to your project request.'
    ELSE 'Your mentor added feedback to your project request.'
  END;
  INSERT INTO public.notifications (user_id, client_request_id, title, body)
  VALUES (v_request.created_by, p_request_id, v_title, v_body);
END;
$$;

REVOKE ALL ON FUNCTION public.record_mentor_decision(uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.record_mentor_decision(uuid, text, text) TO authenticated;
