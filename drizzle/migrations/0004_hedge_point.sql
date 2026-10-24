ALTER TABLE public.strategies DROP CONSTRAINT IF EXISTS strategies_kind_check;
ALTER TABLE public.strategies ADD CONSTRAINT strategies_kind_check CHECK (kind = ANY (ARRAY['reentry'::text, 'pullback'::text, 'short'::text, 'hedge_point'::text]));

ALTER TABLE public.backtests DROP CONSTRAINT IF EXISTS backtests_kind_check;
ALTER TABLE public.backtests ADD CONSTRAINT backtests_kind_check CHECK (kind = ANY (ARRAY['short'::text, 'kalshi_perps'::text, 'hedge_point_flow'::text, 'hedge_point_full'::text]));

-- 1-minute trade-flow bars built from Kraken public Trades (aggressor side per trade). Market data, server-written.
CREATE TABLE public.flow_bars (
  pair text NOT NULL,
  open_time timestamptz NOT NULL,
  open numeric NOT NULL,
  high numeric NOT NULL,
  low numeric NOT NULL,
  close numeric NOT NULL,
  buy_notional numeric NOT NULL DEFAULT 0,
  sell_notional numeric NOT NULL DEFAULT 0,
  buy_volume numeric NOT NULL DEFAULT 0,
  sell_volume numeric NOT NULL DEFAULT 0,
  trades integer NOT NULL DEFAULT 0,
  source text NOT NULL DEFAULT 'kraken_trades',
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pair, open_time)
);
GRANT SELECT ON public.flow_bars TO authenticated;
GRANT ALL ON public.flow_bars TO service_role;
ALTER TABLE public.flow_bars ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in holders read trade-flow bars" ON public.flow_bars FOR SELECT TO authenticated USING (true);

-- Trades cursors: 'live' follows now, 'backfill' walks forward from 30 days ago. Server only.
CREATE TABLE public.flow_cursors (
  pair text NOT NULL,
  lane text NOT NULL CHECK (lane IN ('live', 'backfill')),
  cursor text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  done boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pair, lane)
);
GRANT ALL ON public.flow_cursors TO service_role;
ALTER TABLE public.flow_cursors ENABLE ROW LEVEL SECURITY;

-- Point-in-time estimated dealer gamma from Deribit public options data. Server-written.
CREATE TABLE public.dealer_gamma_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  currency text NOT NULL CHECK (currency IN ('BTC', 'ETH')),
  observed_at timestamptz NOT NULL,
  index_price numeric NOT NULL,
  total_gex numeric NOT NULL,
  gross_gex numeric NOT NULL,
  call_wall numeric,
  put_wall numeric,
  zero_gamma numeric,
  levels jsonb NOT NULL DEFAULT '[]'::jsonb,
  method jsonb NOT NULL DEFAULT '{}'::jsonb,
  instruments integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (currency, observed_at)
);
GRANT SELECT ON public.dealer_gamma_snapshots TO authenticated;
GRANT ALL ON public.dealer_gamma_snapshots TO service_role;
ALTER TABLE public.dealer_gamma_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in holders read dealer gamma snapshots" ON public.dealer_gamma_snapshots FOR SELECT TO authenticated USING (true);
CREATE INDEX dealer_gamma_snapshots_currency_at ON public.dealer_gamma_snapshots (currency, observed_at DESC);

-- The Hedge Point lifecycle per holder, strategy, instrument and book. Server-written, owner-readable.
CREATE TABLE public.hedge_point_state (
  user_id uuid NOT NULL,
  strategy_id uuid NOT NULL,
  pair text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('paper', 'live')),
  state text NOT NULL DEFAULT 'watching' CHECK (state IN ('watching', 'armed', 'entry_pending', 'open', 'exit_pending', 'closed', 'cooldown', 'blocked', 'cancelled')),
  setup jsonb,
  last_bar_at timestamptz,
  cooldown_until timestamptz,
  position_id uuid,
  entry_key text,
  last_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, strategy_id, pair, mode)
);
GRANT SELECT ON public.hedge_point_state TO authenticated;
GRANT ALL ON public.hedge_point_state TO service_role;
ALTER TABLE public.hedge_point_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Holders read their own Hedge Point state" ON public.hedge_point_state FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- Immutable numbered strategy config versions. Server inserts only; never updated or deleted.
CREATE TABLE public.strategy_versions (
  strategy_id uuid NOT NULL,
  version integer NOT NULL CHECK (version >= 1),
  user_id uuid NOT NULL,
  params jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (strategy_id, version)
);
GRANT SELECT ON public.strategy_versions TO authenticated;
GRANT SELECT, INSERT ON public.strategy_versions TO service_role;
ALTER TABLE public.strategy_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Holders read their own strategy versions" ON public.strategy_versions FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.strategy_versions_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'strategy versions are immutable';
END;
$$;
CREATE TRIGGER strategy_versions_no_change BEFORE UPDATE OR DELETE ON public.strategy_versions
FOR EACH ROW EXECUTE FUNCTION public.strategy_versions_immutable();