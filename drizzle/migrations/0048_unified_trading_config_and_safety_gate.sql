CREATE TABLE IF NOT EXISTS public.unified_trading_configs (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  total_capital_usd numeric(18, 2) CHECK (total_capital_usd IS NULL OR total_capital_usd > 0),
  max_allocated_capital_usd numeric(18, 2) CHECK (max_allocated_capital_usd IS NULL OR max_allocated_capital_usd > 0),
  max_capital_per_agent_usd numeric(18, 2) CHECK (max_capital_per_agent_usd IS NULL OR max_capital_per_agent_usd > 0),
  max_capital_per_strategy_usd numeric(18, 2) CHECK (max_capital_per_strategy_usd IS NULL OR max_capital_per_strategy_usd > 0),
  max_position_size_usd numeric(18, 2) CHECK (max_position_size_usd IS NULL OR max_position_size_usd > 0),
  max_concurrent_positions integer CHECK (max_concurrent_positions IS NULL OR max_concurrent_positions > 0),
  max_daily_exposure_usd numeric(18, 2) CHECK (max_daily_exposure_usd IS NULL OR max_daily_exposure_usd > 0),
  max_loss_per_trade_usd numeric(18, 2) CHECK (max_loss_per_trade_usd IS NULL OR max_loss_per_trade_usd > 0),
  max_daily_loss_usd numeric(18, 2) CHECK (max_daily_loss_usd IS NULL OR max_daily_loss_usd > 0),
  max_drawdown_pct numeric(6, 2) NOT NULL DEFAULT 8.50 CHECK (max_drawdown_pct > 0 AND max_drawdown_pct <= 100),
  min_cash_reserve_pct numeric(6, 2) NOT NULL DEFAULT 30.00 CHECK (min_cash_reserve_pct >= 0 AND min_cash_reserve_pct < 100),
  max_asset_exposure_usd numeric(18, 2) CHECK (max_asset_exposure_usd IS NULL OR max_asset_exposure_usd > 0),
  suspended_providers text[] NOT NULL DEFAULT '{}'::text[],
  suspended_agents integer[] NOT NULL DEFAULT '{}'::integer[],
  suspended_strategies uuid[] NOT NULL DEFAULT '{}'::uuid[],
  config_hash text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.unified_trading_configs TO authenticated;
GRANT ALL ON public.unified_trading_configs TO service_role;

ALTER TABLE public.unified_trading_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Holders view own unified trading config" ON public.unified_trading_configs;
CREATE POLICY "Holders view own unified trading config"
  ON public.unified_trading_configs
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE TABLE IF NOT EXISTS public.safety_gate_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  proposal_id uuid,
  temp_id integer,
  strategy_id uuid,
  environment text NOT NULL CHECK (environment IN ('paper', 'live')),
  provider text NOT NULL,
  symbol text NOT NULL,
  side text NOT NULL CHECK (side IN ('buy', 'sell')),
  qty numeric(24, 8) NOT NULL CHECK (qty >= 0),
  price_usd numeric(24, 8) NOT NULL CHECK (price_usd >= 0),
  stake_usd numeric(18, 2) NOT NULL CHECK (stake_usd >= 0),
  config_hash text NOT NULL DEFAULT '',
  dry_run boolean NOT NULL DEFAULT false,
  passed boolean NOT NULL,
  passed_count integer NOT NULL CHECK (passed_count >= 0 AND passed_count <= 15),
  total_steps integer NOT NULL DEFAULT 15 CHECK (total_steps = 15),
  failed_step integer CHECK (failed_step IS NULL OR (failed_step >= 1 AND failed_step <= 15)),
  rejection_reason text,
  order_ref text,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_safety_gate_decisions_user_created
  ON public.safety_gate_decisions (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_safety_gate_decisions_proposal
  ON public.safety_gate_decisions (proposal_id)
  WHERE proposal_id IS NOT NULL;

GRANT SELECT ON public.safety_gate_decisions TO authenticated;
GRANT ALL ON public.safety_gate_decisions TO service_role;

ALTER TABLE public.safety_gate_decisions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Holders view own safety gate decisions" ON public.safety_gate_decisions;
CREATE POLICY "Holders view own safety gate decisions"
  ON public.safety_gate_decisions
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.prevent_safety_gate_decision_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'safety_gate_decisions is append-only';
END;
$$;

DROP TRIGGER IF EXISTS trg_safety_gate_decisions_append_only ON public.safety_gate_decisions;
CREATE TRIGGER trg_safety_gate_decisions_append_only
  BEFORE UPDATE OR DELETE ON public.safety_gate_decisions
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_safety_gate_decision_mutation();