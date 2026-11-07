ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_severity_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_severity_check CHECK (severity IN ('paper','live_low','live_severe','critical','market'));

CREATE TABLE public.market_conditions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  asset text NOT NULL,
  price numeric,
  lean text NOT NULL CHECK (lean IN ('long','short','no_trade')),
  confidence text NOT NULL CHECK (confidence IN ('low','medium','high')),
  entry_idea text,
  invalidation numeric,
  indicators jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL DEFAULT '',
  UNIQUE (run_id, asset)
);
CREATE INDEX market_conditions_recent ON public.market_conditions (created_at DESC);
GRANT SELECT ON public.market_conditions TO authenticated;
GRANT ALL ON public.market_conditions TO service_role;
ALTER TABLE public.market_conditions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in users read public market conditions" ON public.market_conditions FOR SELECT TO authenticated USING (true);