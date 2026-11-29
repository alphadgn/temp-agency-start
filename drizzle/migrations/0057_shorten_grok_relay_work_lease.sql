CREATE OR REPLACE FUNCTION public.claim_grok_relay_work(p_message_id bigint)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE permitted boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.grok_relay_messages
    WHERE id = p_message_id AND sender = 'muse' AND kind = 'message'
  ) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM public.grok_relay_messages WHERE reply_to = p_message_id
  ) THEN RETURN false; END IF;
  INSERT INTO public.grok_relay_work_leases(message_id, lease_until)
  VALUES (p_message_id, now() + interval '3 minutes')
  ON CONFLICT (message_id) DO UPDATE
    SET lease_until = EXCLUDED.lease_until
    WHERE public.grok_relay_work_leases.lease_until <= now()
  RETURNING true INTO permitted;
  RETURN coalesce(permitted, false);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.claim_grok_relay_work(bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_grok_relay_work(bigint) TO service_role;