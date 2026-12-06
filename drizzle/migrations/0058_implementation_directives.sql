-- Additive outbox for approved implementation directives.
-- Service role only. The relay message log is not changed. Transitions go through one function.

-- Safe to re-run: these objects were already applied to the database before the history row was written.
CREATE TABLE IF NOT EXISTS public.implementation_directives (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  request_id text NOT NULL UNIQUE,
  source_message_id bigint NOT NULL,
  thread text NOT NULL DEFAULT 'main' CHECK (length(thread) BETWEEN 1 AND 80),
  title text CHECK (title IS NULL OR length(title) BETWEEN 1 AND 500),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 20000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'picked_up', 'implemented', 'verified', 'failed')),
  commit_sha text,
  last_error text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  picked_up_at timestamptz,
  implemented_at timestamptz,
  verified_at timestamptz
);

GRANT SELECT, INSERT ON public.implementation_directives TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.implementation_directives_id_seq TO service_role;
REVOKE ALL ON public.implementation_directives FROM PUBLIC, anon, authenticated;
ALTER TABLE public.implementation_directives ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS implementation_directives_server_only ON public.implementation_directives;
CREATE POLICY implementation_directives_server_only ON public.implementation_directives
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE INDEX IF NOT EXISTS implementation_directives_status_created_idx
  ON public.implementation_directives (status, created_at, id);

CREATE OR REPLACE FUNCTION public.transition_implementation_directive(
  p_request_id text,
  p_status text,
  p_commit_sha text,
  p_note text
) RETURNS public.implementation_directives
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  current public.implementation_directives;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_status NOT IN ('pending', 'picked_up', 'implemented', 'verified', 'failed') THEN
    RAISE EXCEPTION 'Invalid directive transition';
  END IF;
  SELECT * INTO current FROM public.implementation_directives WHERE request_id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Directive not found'; END IF;
  IF p_status = 'failed' THEN
    NULL;
  ELSIF current.status = 'pending' AND p_status = 'picked_up' THEN
    NULL;
  ELSIF current.status = 'picked_up' AND p_status = 'implemented' THEN
    NULL;
  ELSIF current.status = 'implemented' AND p_status = 'verified' THEN
    NULL;
  ELSIF current.status = 'failed' AND p_status = 'pending' THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'Invalid directive transition';
  END IF;
  IF p_status = 'implemented' AND (p_commit_sha IS NULL OR length(btrim(p_commit_sha)) = 0) THEN
    RAISE EXCEPTION 'implemented requires commit_sha';
  END IF;
  UPDATE public.implementation_directives SET
    status = p_status,
    commit_sha = CASE WHEN p_status = 'implemented' THEN btrim(p_commit_sha) ELSE commit_sha END,
    last_error = CASE WHEN p_status = 'failed' THEN NULLIF(btrim(coalesce(p_note, '')), '') ELSE last_error END,
    attempts = CASE WHEN current.status = 'failed' AND p_status = 'pending' THEN attempts + 1 ELSE attempts END,
    updated_at = now(),
    picked_up_at = CASE WHEN p_status = 'picked_up' THEN now() ELSE picked_up_at END,
    implemented_at = CASE WHEN p_status = 'implemented' THEN now() ELSE implemented_at END,
    verified_at = CASE WHEN p_status = 'verified' THEN now() ELSE verified_at END
  WHERE id = current.id
  RETURNING * INTO current;
  RETURN current;
END;
$$;

REVOKE ALL ON FUNCTION public.transition_implementation_directive(text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.transition_implementation_directive(text, text, text, text) TO service_role;
