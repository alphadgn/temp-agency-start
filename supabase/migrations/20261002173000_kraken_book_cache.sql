-- One Kraken balance read shared by every server instance. Without it, each
-- panel on a page read Kraken on its own, in parallel, from different workers;
-- their nonces reached Kraken out of order ("Invalid nonce") and the key was
-- paused. The scope is a hash of the API key, never the key itself.
CREATE TABLE IF NOT EXISTS public.kraken_book_cache (
  scope text PRIMARY KEY,
  book jsonb,
  read_at timestamptz,
  lease_until timestamptz
);

ALTER TABLE public.kraken_book_cache ENABLE ROW LEVEL SECURITY;
-- No policy: only the service role reads or writes it.

-- Take the right to read Kraken for this key for a short while. True for
-- exactly one caller until the lease runs out or is released.
CREATE OR REPLACE FUNCTION public.claim_kraken_read(_scope text, _lease_seconds integer)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.kraken_book_cache (scope) VALUES (_scope)
  ON CONFLICT (scope) DO NOTHING;
  UPDATE public.kraken_book_cache
     SET lease_until = now() + make_interval(secs => _lease_seconds)
   WHERE scope = _scope
     AND (lease_until IS NULL OR lease_until < now());
  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_kraken_read(text, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_kraken_read(text, integer) TO service_role;
