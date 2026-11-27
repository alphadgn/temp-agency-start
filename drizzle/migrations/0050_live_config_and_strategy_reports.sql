-- Five-section live trading configuration and super-admin strategy reports.
-- Additive only: new columns, one new table, one new function.
-- Additive only. Access matches 0046 and 0049.

ALTER TABLE public.unified_trading_configs
  ADD COLUMN IF NOT EXISTS per_trade_amount_usd numeric(18, 2),
  ADD COLUMN IF NOT EXISTS reserve_balance_usd numeric(18, 2),
  ADD COLUMN IF NOT EXISTS max_total_exposure_usd numeric(18, 2),
  ADD COLUMN IF NOT EXISTS approved_instruments text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS position_sizing_method text NOT NULL DEFAULT 'fixed_dollar',
  ADD COLUMN IF NOT EXISTS fixed_asset_quantity numeric(24, 8),
  ADD COLUMN IF NOT EXISTS percent_of_capital numeric(6, 2),
  ADD COLUMN IF NOT EXISTS max_daily_trades integer,
  ADD COLUMN IF NOT EXISTS max_slippage_pct numeric(6, 3),
  ADD COLUMN IF NOT EXISTS order_duration text NOT NULL DEFAULT 'gfd',
  ADD COLUMN IF NOT EXISTS order_types text[] NOT NULL DEFAULT '{limit}'::text[],
  ADD COLUMN IF NOT EXISTS strategy_actions text[] NOT NULL DEFAULT '{buy,hold,dca,sell,stop_loss,take_profit}'::text[],
  ADD COLUMN IF NOT EXISTS account_stop_floor_pct numeric(6, 2),
  ADD COLUMN IF NOT EXISTS max_consecutive_losses integer,
  ADD COLUMN IF NOT EXISTS pause_on_max_daily_loss boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pause_on_peak_drawdown boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS pause_on_consecutive_losses boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS execution_mode text NOT NULL DEFAULT 'manual',
  ADD COLUMN IF NOT EXISTS perm_open_positions boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS perm_close_positions boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS perm_modify_orders boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS perm_manage_protective boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS perm_execute_strategies boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS withdrawals_locked boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS environment_choice text NOT NULL DEFAULT 'paper',
  ADD COLUMN IF NOT EXISTS provider_choice text NOT NULL DEFAULT 'robinhood_mcp',
  ADD COLUMN IF NOT EXISTS peak_equity_usd numeric(18, 2),
  ADD COLUMN IF NOT EXISTS consecutive_losses integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS permissions_confirmed boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'unified_trading_configs_live_sections_chk') THEN
    ALTER TABLE public.unified_trading_configs
      ADD CONSTRAINT unified_trading_configs_live_sections_chk
      CHECK (
        position_sizing_method IN ('fixed_dollar', 'fixed_quantity', 'percent_capital')
        AND order_duration IN ('gfd', 'gtc')
        AND execution_mode IN ('manual', 'autonomous')
        AND environment_choice IN ('paper', 'live')
        AND provider_choice = 'robinhood_mcp'
        AND withdrawals_locked = true
        AND pause_on_max_daily_loss = true
        AND pause_on_peak_drawdown = true
        AND pause_on_consecutive_losses = true
        AND (per_trade_amount_usd IS NULL OR per_trade_amount_usd > 0)
        AND (reserve_balance_usd IS NULL OR reserve_balance_usd >= 0)
        AND (max_total_exposure_usd IS NULL OR max_total_exposure_usd > 0)
        AND consecutive_losses >= 0
      );
  END IF;
END $$;

ALTER TABLE public.safety_gate_decisions
  ADD COLUMN IF NOT EXISTS rejection_code text;

CREATE TABLE IF NOT EXISTS public.strategy_check_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_at timestamptz NOT NULL DEFAULT now(),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  headline text NOT NULL,
  summary text NOT NULL DEFAULT '',
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  flags jsonb NOT NULL DEFAULT '[]'::jsonb,
  paper_net_usd numeric(18, 2) NOT NULL DEFAULT 0,
  flag_count integer NOT NULL DEFAULT 0 CHECK (flag_count >= 0),
  status text NOT NULL CHECK (status IN ('ready', 'failed', 'superseded')),
  created_at timestamptz NOT NULL DEFAULT now(),
  report_date date NOT NULL UNIQUE
);

CREATE INDEX IF NOT EXISTS strategy_check_reports_recent
  ON public.strategy_check_reports (report_date DESC);

GRANT ALL ON public.strategy_check_reports TO service_role;
REVOKE ALL ON public.strategy_check_reports FROM PUBLIC, anon, authenticated;
ALTER TABLE public.strategy_check_reports ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'strategy_check_reports'
      AND policyname = 'strategy_check_reports_server_only'
  ) THEN
    CREATE POLICY strategy_check_reports_server_only
      ON public.strategy_check_reports
      AS RESTRICTIVE
      FOR ALL
      TO anon, authenticated
      USING (false)
      WITH CHECK (false);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.ingest_strategy_check_report(payload jsonb)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_date date;
  v_id uuid;
  v_flags jsonb := COALESCE(payload->'flags', '[]'::jsonb);
  v_status text := COALESCE(payload->>'status', 'ready');
BEGIN
  IF v_status NOT IN ('ready', 'failed', 'superseded') THEN
    RAISE EXCEPTION 'strategy report status must be ready, failed, or superseded';
  END IF;
  IF jsonb_typeof(v_flags) <> 'array' THEN
    RAISE EXCEPTION 'strategy report flags must be a JSON array';
  END IF;
  v_date := COALESCE((payload->>'report_date')::date, (timezone('America/New_York', now()))::date);
  INSERT INTO public.strategy_check_reports (
    run_at, window_start, window_end, headline, summary, sections, flags,
    paper_net_usd, flag_count, status, report_date
  ) VALUES (
    COALESCE((payload->>'run_at')::timestamptz, now()),
    COALESCE((payload->>'window_start')::timestamptz, now() - interval '24 hours'),
    COALESCE((payload->>'window_end')::timestamptz, now()),
    COALESCE(payload->>'headline', 'Daily Strategy Check'),
    COALESCE(payload->>'summary', ''),
    COALESCE(payload->'sections', '[]'::jsonb),
    v_flags,
    COALESCE((payload->>'paper_net_usd')::numeric, 0),
    COALESCE((payload->>'flag_count')::integer, jsonb_array_length(v_flags)),
    v_status,
    v_date
  )
  ON CONFLICT (report_date) DO UPDATE SET
    run_at = EXCLUDED.run_at,
    window_start = EXCLUDED.window_start,
    window_end = EXCLUDED.window_end,
    headline = EXCLUDED.headline,
    summary = EXCLUDED.summary,
    sections = EXCLUDED.sections,
    flags = EXCLUDED.flags,
    paper_net_usd = EXCLUDED.paper_net_usd,
    flag_count = EXCLUDED.flag_count,
    status = EXCLUDED.status
  RETURNING id INTO v_id;

  DELETE FROM public.strategy_check_reports
  WHERE report_date < (timezone('America/New_York', now()))::date - 30;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ingest_strategy_check_report(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ingest_strategy_check_report(jsonb) TO service_role;

INSERT INTO public.strategy_check_reports (
  run_at, window_start, window_end, headline, summary, sections, flags,
  paper_net_usd, flag_count, status, report_date
) VALUES (
  '2026-11-26T14:00:00Z',
  '2026-11-25T14:00:00Z',
  '2026-11-26T14:00:00Z',
  'NO TRADE',
  'No strategy was retired. Chat stayed silent because the run completed. Four flags on paper setups.',
  '["Paper net P&L","Flags","Window Wed 9:00 AM through Thu 9:00 AM ET"]'::jsonb,
  '[
    {"id":"reentry-1-7","title":"RE-ENTRY 1-7","severity":"high","symbol":"paper · SOL","detail":"Six duplicate longs on one signal. Senior trader flagged the setup for the Researcher. A flag does not pause the strategy.","resolved":false,"resolvedAt":null},
    {"id":"hedge-5-6","title":"HEDGE POINT 5-6","severity":"medium","symbol":"paper · SOL","detail":"Duplicate long, daily trend bearish.","resolved":false,"resolvedAt":null},
    {"id":"hedge-6-5","title":"HEDGE POINT 6-5","severity":"low","symbol":"paper · BTC","detail":"Duplicate long. Still open.","resolved":false,"resolvedAt":null},
    {"id":"pullback-3","title":"PULLBACK 3","severity":"medium","symbol":"paper · AVAX","detail":"Reward-to-risk slipped under 2:1 after fees.","resolved":false,"resolvedAt":null}
  ]'::jsonb,
  33.11,
  4,
  'ready',
  '2026-11-26'
)
ON CONFLICT (report_date) DO NOTHING;
