CREATE TABLE public.equity_conditions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id text NOT NULL,
  venue text NOT NULL DEFAULT 'robinhood' CHECK (venue IN ('robinhood')),
  asset text NOT NULL,
  price numeric,
  lean text NOT NULL CHECK (lean IN ('long', 'short', 'no_trade')),
  confidence text NOT NULL CHECK (confidence IN ('low', 'medium', 'high')),
  entry_idea text,
  invalidation numeric,
  indicators jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, venue, asset)
);
CREATE INDEX equity_conditions_created_idx ON public.equity_conditions (created_at DESC);
-- Append-only: the server may add and read, never change or remove.
GRANT SELECT, INSERT ON public.equity_conditions TO service_role;
ALTER TABLE public.equity_conditions ENABLE ROW LEVEL SECURITY;
CREATE POLICY equity_conditions_server_only ON public.equity_conditions AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.intern_feed_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id text NOT NULL,
  venue text NOT NULL CHECK (venue IN ('kraken', 'robinhood')),
  total integer NOT NULL DEFAULT 0 CHECK (total >= 0),
  fresh integer NOT NULL DEFAULT 0 CHECK (fresh >= 0),
  flagged integer NOT NULL DEFAULT 0 CHECK (flagged >= 0),
  withheld integer NOT NULL DEFAULT 0 CHECK (withheld >= 0),
  unavailable integer NOT NULL DEFAULT 0 CHECK (unavailable >= 0),
  assets jsonb NOT NULL DEFAULT '[]'::jsonb,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, venue)
);
CREATE INDEX intern_feed_reports_updated_idx ON public.intern_feed_reports (venue, updated_at DESC);
GRANT SELECT, INSERT, UPDATE ON public.intern_feed_reports TO service_role;
ALTER TABLE public.intern_feed_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY intern_feed_reports_server_only ON public.intern_feed_reports AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);