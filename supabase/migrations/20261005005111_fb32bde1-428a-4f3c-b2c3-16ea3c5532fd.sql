CREATE TABLE public.help_desk_limits (
  identity_hash text PRIMARY KEY,
  window_start timestamptz NOT NULL DEFAULT now(),
  message_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.help_desk_limits TO service_role;
REVOKE ALL ON public.help_desk_limits FROM PUBLIC, anon, authenticated;
ALTER TABLE public.help_desk_limits ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.claim_help_desk_message(p_identity_hash text, p_limit integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE permitted boolean;
BEGIN
  IF current_setting('request.jwt.claim.role', true) IS DISTINCT FROM 'service_role' THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  IF length(p_identity_hash) <> 64 OR p_identity_hash !~ '^[a-f0-9]{64}$' OR p_limit NOT IN (15, 40) THEN
    RAISE EXCEPTION 'Invalid limit input';
  END IF;
  INSERT INTO public.help_desk_limits(identity_hash, window_start, message_count)
  VALUES (p_identity_hash, now(), 1)
  ON CONFLICT (identity_hash) DO UPDATE SET
    window_start = CASE WHEN help_desk_limits.window_start <= now() - interval '1 hour' THEN now() ELSE help_desk_limits.window_start END,
    message_count = CASE WHEN help_desk_limits.window_start <= now() - interval '1 hour' THEN 1 ELSE help_desk_limits.message_count + 1 END,
    updated_at = now()
  WHERE help_desk_limits.window_start <= now() - interval '1 hour' OR help_desk_limits.message_count < p_limit
  RETURNING true INTO permitted;
  RETURN coalesce(permitted, false);
END $$;
REVOKE ALL ON FUNCTION public.claim_help_desk_message(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_help_desk_message(text, integer) TO service_role;