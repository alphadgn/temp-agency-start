REVOKE INSERT, UPDATE, DELETE ON public.wallet_links FROM authenticated;
DROP POLICY IF EXISTS wallet_links_all_own ON public.wallet_links;
CREATE POLICY wallet_links_select_own ON public.wallet_links FOR SELECT TO authenticated USING (auth.uid() = user_id);
ALTER TABLE public.wallet_links ADD CONSTRAINT wallet_links_address_lower CHECK (address = lower(address));
CREATE UNIQUE INDEX wallet_links_address_unique ON public.wallet_links (address);

CREATE TABLE public.siwe_used_nonces (
  nonce text PRIMARY KEY,
  expires_at timestamptz NOT NULL,
  used_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.siwe_used_nonces TO service_role;
ALTER TABLE public.siwe_used_nonces ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.consume_siwe_nonce(_nonce text, _expires_at timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  DELETE FROM public.siwe_used_nonces WHERE expires_at < now() - interval '1 day';
  INSERT INTO public.siwe_used_nonces (nonce, expires_at) VALUES (_nonce, _expires_at)
  ON CONFLICT (nonce) DO NOTHING;
  RETURN FOUND;
END $$;
REVOKE EXECUTE ON FUNCTION public.consume_siwe_nonce(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_siwe_nonce(text, timestamptz) TO service_role;