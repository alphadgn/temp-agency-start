-- Market data, backtests and app controls are served only through server functions (service role).
DROP POLICY IF EXISTS "Signed-in holders read backtests" ON public.backtests;
REVOKE ALL ON public.backtests FROM anon, authenticated;
GRANT ALL ON public.backtests TO service_role;

DROP POLICY IF EXISTS "candles are public price data" ON public.candles;
REVOKE ALL ON public.candles FROM anon, authenticated;
GRANT ALL ON public.candles TO service_role;

DROP POLICY IF EXISTS app_controls_public_read ON public.app_controls;
REVOKE ALL ON public.app_controls FROM anon, authenticated;
GRANT ALL ON public.app_controls TO service_role;

DROP POLICY IF EXISTS "Settled Kalshi market data is public" ON public.kalshi_settled_markets;
REVOKE ALL ON public.kalshi_settled_markets FROM anon, authenticated;
GRANT ALL ON public.kalshi_settled_markets TO service_role;

-- Artwork: everyone reads through a server function; only an admin row may read or update directly.
DROP POLICY IF EXISTS artwork_settings_public_read ON public.artwork_settings;
CREATE POLICY artwork_settings_admin_read ON public.artwork_settings
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid() AND user_roles.role = 'admin'::public.app_role));
REVOKE ALL ON public.artwork_settings FROM anon, authenticated;
GRANT SELECT, UPDATE ON public.artwork_settings TO authenticated;
GRANT ALL ON public.artwork_settings TO service_role;

-- Server-only tables: no direct access at all.
REVOKE ALL ON public.candle_backfill, public.flow_cursors, public.flow_bars, public.dealer_gamma_snapshots,
  public.kalshi_credentials, public.kalshi_history_cursors, public.system_events
  FROM anon, authenticated;
GRANT ALL ON public.candle_backfill, public.flow_cursors, public.flow_bars, public.dealer_gamma_snapshots,
  public.kalshi_credentials, public.kalshi_history_cursors, public.system_events
  TO service_role;

-- Nobody outside the server maintains tables.
REVOKE MAINTAIN ON ALL TABLES IN SCHEMA public FROM anon, authenticated;