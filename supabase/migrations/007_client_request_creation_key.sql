-- Retry-safe client request creation. Existing requests keep a null key.
ALTER TABLE public.client_requests
  ADD COLUMN IF NOT EXISTS creation_key uuid;

CREATE UNIQUE INDEX IF NOT EXISTS idx_client_requests_creator_creation_key
  ON public.client_requests(created_by, creation_key)
  WHERE creation_key IS NOT NULL;
