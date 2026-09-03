GRANT ALL ON public.account_entries TO service_role;
GRANT ALL ON public.trading_accounts TO service_role;
GRANT ALL ON public.venue_nonces TO service_role;
REVOKE ALL ON public.account_entries FROM anon, authenticated;
REVOKE ALL ON public.trading_accounts FROM anon, authenticated;
REVOKE ALL ON public.venue_nonces FROM anon, authenticated;