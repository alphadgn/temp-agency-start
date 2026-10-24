-- These tables are server-only (service role). An explicit deny-all policy records that intent;
-- anon and authenticated also hold no table privileges on them.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['app_controls','backtests','candle_backfill','candles','dealer_gamma_snapshots','flow_bars','flow_cursors','kalshi_credentials','kalshi_history_cursors','kalshi_settled_markets','kraken_book_cache','kraken_credentials','mail_test_limits','robinhood_credentials','service_config','siwe_used_nonces','system_events','trading_credentials']
  LOOP
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false)', t || '_server_only', t);
  END LOOP;
END $$;