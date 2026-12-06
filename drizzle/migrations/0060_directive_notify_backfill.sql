-- Listener backfill for implementation directives created before the webhook.
-- Service role only. Status changes stay on transition_implementation_directive.

-- Safe to re-run: these objects were already applied to the database before the history row was written.
ALTER TABLE public.implementation_directives
  ADD COLUMN IF NOT EXISTS last_notified_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_notify_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS notify_attempts integer NOT NULL DEFAULT 0 CHECK (notify_attempts >= 0);

CREATE OR REPLACE FUNCTION public.record_directive_notify(
  p_request_id text,
  p_at timestamptz,
  p_sent boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  UPDATE public.implementation_directives SET
    notify_attempts = notify_attempts + 1,
    last_notify_attempt_at = p_at,
    last_notified_at = CASE WHEN p_sent THEN p_at ELSE last_notified_at END
  WHERE request_id = p_request_id
    AND status = 'pending';
END;
$$;

REVOKE ALL ON FUNCTION public.record_directive_notify(text, timestamptz, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_directive_notify(text, timestamptz, boolean) TO service_role;
