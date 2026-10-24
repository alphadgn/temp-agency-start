-- Settled Kalshi crypto-threshold markets with their hourly quotes before close (public market data).
CREATE TABLE public.kalshi_settled_markets (
  ticker text PRIMARY KEY,
  event_ticker text NOT NULL,
  series text NOT NULL,
  asset text NOT NULL,
  strike_type text NOT NULL,
  floor_strike double precision,
  cap_strike double precision,
  close_time timestamptz NOT NULL,
  result text NOT NULL CHECK (result IN ('yes','no')),
  expiration_value double precision,
  fee_multiplier double precision NOT NULL DEFAULT 1,
  quotes jsonb NOT NULL DEFAULT '[]'::jsonb,
  fetched_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX kalshi_settled_markets_series_close ON public.kalshi_settled_markets (series, close_time);
GRANT SELECT ON public.kalshi_settled_markets TO anon, authenticated;
GRANT ALL ON public.kalshi_settled_markets TO service_role;
ALTER TABLE public.kalshi_settled_markets ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Settled Kalshi market data is public" ON public.kalshi_settled_markets FOR SELECT TO anon, authenticated USING (true);

-- Walk state for the settled-market history, one row per series.
CREATE TABLE public.kalshi_history_cursors (
  series text PRIMARY KEY,
  oldest_tried date,
  newest_tried date,
  misses integer NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.kalshi_history_cursors TO service_role;
ALTER TABLE public.kalshi_history_cursors ENABLE ROW LEVEL SECURITY;

-- The holder's Kalshi Event Edge settings. Written only by the server after validation.
CREATE TABLE public.event_edge_settings (
  user_id uuid PRIMARY KEY,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.event_edge_settings TO authenticated;
GRANT ALL ON public.event_edge_settings TO service_role;
ALTER TABLE public.event_edge_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Holders read their own Event Edge settings" ON public.event_edge_settings FOR SELECT TO authenticated USING (auth.uid() = user_id);