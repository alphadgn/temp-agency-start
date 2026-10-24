DROP POLICY IF EXISTS "Signed-in holders read trade-flow bars" ON public.flow_bars;
DROP POLICY IF EXISTS "Signed-in holders read dealer gamma snapshots" ON public.dealer_gamma_snapshots;
REVOKE SELECT ON public.flow_bars FROM authenticated;
REVOKE SELECT ON public.dealer_gamma_snapshots FROM authenticated;
COMMENT ON TABLE public.flow_bars IS 'Public Kraken trade-flow bars; server-written and server-read only.';
COMMENT ON TABLE public.dealer_gamma_snapshots IS 'Estimated dealer gamma from Deribit public data; server-written and server-read only.';