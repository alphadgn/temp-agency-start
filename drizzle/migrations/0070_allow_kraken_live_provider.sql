ALTER TABLE public.unified_trading_configs DROP CONSTRAINT unified_trading_configs_live_sections_chk;
ALTER TABLE public.unified_trading_configs ADD CONSTRAINT unified_trading_configs_live_sections_chk CHECK (
  position_sizing_method = ANY (ARRAY['fixed_dollar'::text, 'fixed_quantity'::text, 'percent_capital'::text])
  AND order_duration = ANY (ARRAY['gfd'::text, 'gtc'::text])
  AND execution_mode = ANY (ARRAY['manual'::text, 'autonomous'::text])
  AND environment_choice = ANY (ARRAY['paper'::text, 'live'::text])
  AND provider_choice = ANY (ARRAY['robinhood_mcp'::text, 'kraken'::text])
  AND withdrawals_locked = true
  AND pause_on_max_daily_loss = true
  AND pause_on_peak_drawdown = true
  AND pause_on_consecutive_losses = true
  AND (per_trade_amount_usd IS NULL OR per_trade_amount_usd > 0)
  AND (reserve_balance_usd IS NULL OR reserve_balance_usd >= 0)
  AND (max_total_exposure_usd IS NULL OR max_total_exposure_usd > 0)
  AND consecutive_losses >= 0
);