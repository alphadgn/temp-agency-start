CREATE TABLE public.mail_test_limits (
  key_hash text PRIMARY KEY CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  window_start timestamptz NOT NULL DEFAULT now(),
  sent_count integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.mail_test_limits FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.mail_test_limits TO service_role;
ALTER TABLE public.mail_test_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.claim_mail_test(p_key_hash text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE permitted boolean;
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_key_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Invalid key'; END IF;
  INSERT INTO public.mail_test_limits(key_hash, window_start, sent_count) VALUES (p_key_hash, now(), 1)
  ON CONFLICT (key_hash) DO UPDATE SET
    window_start = CASE WHEN mail_test_limits.window_start <= now() - interval '1 hour' THEN now() ELSE mail_test_limits.window_start END,
    sent_count = CASE WHEN mail_test_limits.window_start <= now() - interval '1 hour' THEN 1 ELSE mail_test_limits.sent_count + 1 END,
    updated_at = now()
  WHERE mail_test_limits.window_start <= now() - interval '1 hour' OR mail_test_limits.sent_count < 3
  RETURNING true INTO permitted;
  RETURN coalesce(permitted, false);
END $$;
REVOKE ALL ON FUNCTION public.claim_mail_test(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_mail_test(text) TO service_role;