REVOKE ALL ON FUNCTION public.v14_credit_paper_close() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.v14_record_wallet_link() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.v14_credit_paper_close() TO service_role;
GRANT EXECUTE ON FUNCTION public.v14_record_wallet_link() TO service_role;