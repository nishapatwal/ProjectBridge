-- Pre-AI matching runs have no validated AI relevance assessment. Preserve their
-- rows as history, but require a new run before displaying or approving matches.
UPDATE public.client_requests
SET matching_brief_id = NULL,
    matching_completed_at = NULL
WHERE matching_completed_at IS NOT NULL;
