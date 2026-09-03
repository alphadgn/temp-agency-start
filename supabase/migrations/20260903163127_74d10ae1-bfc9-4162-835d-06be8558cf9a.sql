REVOKE EXECUTE ON FUNCTION public.next_venue_nonce(text, numeric) FROM anon, authenticated, PUBLIC;
REVOKE EXECUTE ON FUNCTION public.update_updated_at_column() FROM anon, authenticated, PUBLIC;
CREATE POLICY venue_nonces_no_access ON public.venue_nonces FOR SELECT TO authenticated USING (false);