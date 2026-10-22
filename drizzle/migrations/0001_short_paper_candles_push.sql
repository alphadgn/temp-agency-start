-- 1. Short (paper) strategies: a new strategy kind, and a position side.
ALTER TABLE public.strategies DROP CONSTRAINT IF EXISTS strategies_kind_check;
ALTER TABLE public.strategies ADD CONSTRAINT strategies_kind_check CHECK (kind = ANY (ARRAY['reentry'::text, 'pullback'::text, 'short'::text]));

ALTER TABLE public.positions ADD COLUMN IF NOT EXISTS side text NOT NULL DEFAULT 'long';
ALTER TABLE public.positions ADD CONSTRAINT positions_side_check CHECK (side = ANY (ARRAY['long'::text, 'short'::text]));
-- A short can only ever be paper: live shorting needs margin or futures, which this app never uses.
ALTER TABLE public.positions ADD CONSTRAINT positions_short_is_paper CHECK (side = 'long' OR mode = 'paper');

-- 2. Historical price store: public Kraken candles, server-written.
CREATE TABLE public.candles (
  pair text NOT NULL,
  interval_minutes integer NOT NULL CHECK (interval_minutes IN (1, 5, 15, 60, 240, 1440)),
  open_time timestamptz NOT NULL,
  open numeric NOT NULL,
  high numeric NOT NULL,
  low numeric NOT NULL,
  close numeric NOT NULL,
  volume numeric NOT NULL,
  vwap numeric,
  trades integer,
  source text NOT NULL DEFAULT 'ohlc' CHECK (source IN ('ohlc', 'trades')),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pair, interval_minutes, open_time)
);
GRANT SELECT ON public.candles TO anon, authenticated;
GRANT ALL ON public.candles TO service_role;
ALTER TABLE public.candles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "candles are public price data" ON public.candles FOR SELECT TO anon, authenticated USING (true);

-- Resumable cursor for extending 1h and 1d candles back from Kraken's public Trades history.
CREATE TABLE public.candle_backfill (
  pair text NOT NULL,
  interval_minutes integer NOT NULL,
  period_start timestamptz NOT NULL,
  cursor text NOT NULL,
  o numeric,
  h numeric,
  l numeric,
  c numeric,
  v numeric NOT NULL DEFAULT 0,
  pv numeric NOT NULL DEFAULT 0,
  trades integer NOT NULL DEFAULT 0,
  empty_periods integer NOT NULL DEFAULT 0,
  exhausted boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (pair, interval_minutes)
);
GRANT ALL ON public.candle_backfill TO service_role;
ALTER TABLE public.candle_backfill ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.candle_coverage()
RETURNS TABLE(pair text, candles bigint, since timestamptz, latest timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public
AS $$
  SELECT c.pair, count(*)::bigint, min(c.open_time), max(c.open_time)
  FROM public.candles c
  GROUP BY c.pair
  ORDER BY c.pair
$$;
GRANT EXECUTE ON FUNCTION public.candle_coverage() TO anon, authenticated, service_role;

-- 3. Web Push subscriptions: owner-readable, written only by server code.
CREATE TABLE public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_success_at timestamptz,
  last_error text,
  failures integer NOT NULL DEFAULT 0
);
CREATE INDEX push_subscriptions_user_idx ON public.push_subscriptions (user_id);
GRANT SELECT ON public.push_subscriptions TO authenticated;
GRANT ALL ON public.push_subscriptions TO service_role;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "holders read their own push subscriptions" ON public.push_subscriptions FOR SELECT TO authenticated USING (auth.uid() = user_id);