CREATE UNIQUE INDEX IF NOT EXISTS employment_events_fill_trade_uniq
  ON public.employment_events ((payload->>'venue'), (payload->>'tradeId'))
  WHERE type = 'fill';

CREATE TABLE public.risk_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  temp_id integer,
  strategy_id uuid,
  model text NOT NULL,
  input_summary jsonb NOT NULL,
  review jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.risk_reviews TO authenticated;
GRANT ALL ON public.risk_reviews TO service_role;
ALTER TABLE public.risk_reviews ENABLE ROW LEVEL SECURITY;
CREATE POLICY risk_reviews_select_own ON public.risk_reviews FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE INDEX risk_reviews_user_created ON public.risk_reviews (user_id, created_at DESC);