-- Stored public market structure for Think Tank reviews.
-- Service role only. No holder balances, orders, or credentials.

CREATE TABLE IF NOT EXISTS public.cme_btc_gaps (
  open_date date PRIMARY KEY,
  low numeric NOT NULL,
  high numeric NOT NULL,
  far numeric NOT NULL,
  status text NOT NULL CHECK (status IN ('unfilled', 'partially_filled', 'filled')),
  filled_at date,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.depth_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pair text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  bids jsonb NOT NULL,
  asks jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS depth_snapshots_pair_observed_idx ON public.depth_snapshots (pair, observed_at DESC);

CREATE TABLE IF NOT EXISTS public.spread_samples (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  pair text NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  spread_pct numeric NOT NULL
);
CREATE INDEX IF NOT EXISTS spread_samples_pair_observed_idx ON public.spread_samples (pair, observed_at DESC);

CREATE TABLE IF NOT EXISTS public.cot_readings (
  market text NOT NULL CHECK (market IN ('BTC', 'ETH')),
  report_date date NOT NULL,
  net numeric NOT NULL,
  observed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (market, report_date)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.cme_btc_gaps, public.depth_snapshots, public.spread_samples, public.cot_readings TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.depth_snapshots_id_seq, public.spread_samples_id_seq TO service_role;
REVOKE ALL ON public.cme_btc_gaps, public.depth_snapshots, public.spread_samples, public.cot_readings FROM PUBLIC, anon, authenticated;

ALTER TABLE public.cme_btc_gaps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.depth_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.spread_samples ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cot_readings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cme_btc_gaps_server_only ON public.cme_btc_gaps;
CREATE POLICY cme_btc_gaps_server_only ON public.cme_btc_gaps AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS depth_snapshots_server_only ON public.depth_snapshots;
CREATE POLICY depth_snapshots_server_only ON public.depth_snapshots AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS spread_samples_server_only ON public.spread_samples;
CREATE POLICY spread_samples_server_only ON public.spread_samples AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
DROP POLICY IF EXISTS cot_readings_server_only ON public.cot_readings;
CREATE POLICY cot_readings_server_only ON public.cot_readings AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
