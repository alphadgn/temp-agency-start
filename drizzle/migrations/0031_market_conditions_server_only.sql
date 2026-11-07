DROP POLICY IF EXISTS "Signed-in users read public market conditions" ON public.market_conditions;
REVOKE ALL ON public.market_conditions FROM anon, authenticated;
CREATE POLICY market_conditions_server_only ON public.market_conditions AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);