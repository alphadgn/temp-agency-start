-- Think Tank analysis stores. Additive only. Service role reads and writes.
-- anon and authenticated are denied. No change to orders, the kill switch,
-- or live route activation.

CREATE TABLE public.cme_gaps (
  id text PRIMARY KEY,
  low numeric NOT NULL,
  high numeric NOT NULL,
  open_date timestamptz NOT NULL,
  fill_status text NOT NULL CHECK (fill_status IN ('unfilled', 'partial', 'filled')),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.cme_gaps TO service_role;
REVOKE ALL ON public.cme_gaps FROM PUBLIC, anon, authenticated;
ALTER TABLE public.cme_gaps ENABLE ROW LEVEL SECURITY;
CREATE POLICY cme_gaps_server_only ON public.cme_gaps AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.book_depth_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset text NOT NULL,
  pair text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  mid numeric,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX book_depth_snapshots_asset_recent ON public.book_depth_snapshots (asset, captured_at DESC);
GRANT ALL ON public.book_depth_snapshots TO service_role;
REVOKE ALL ON public.book_depth_snapshots FROM PUBLIC, anon, authenticated;
ALTER TABLE public.book_depth_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY book_depth_snapshots_server_only ON public.book_depth_snapshots AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.pair_spread_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  spread_pct numeric NOT NULL
);
CREATE INDEX pair_spread_history_asset_recent ON public.pair_spread_history (asset, captured_at DESC);
GRANT ALL ON public.pair_spread_history TO service_role;
REVOKE ALL ON public.pair_spread_history FROM PUBLIC, anon, authenticated;
ALTER TABLE public.pair_spread_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY pair_spread_history_server_only ON public.pair_spread_history AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.cot_readings (
  asset text NOT NULL CHECK (asset IN ('BTC', 'ETH')),
  report_date date NOT NULL,
  net_managed numeric NOT NULL,
  open_interest numeric,
  PRIMARY KEY (asset, report_date)
);
GRANT ALL ON public.cot_readings TO service_role;
REVOKE ALL ON public.cot_readings FROM PUBLIC, anon, authenticated;
ALTER TABLE public.cot_readings ENABLE ROW LEVEL SECURITY;
CREATE POLICY cot_readings_server_only ON public.cot_readings AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
