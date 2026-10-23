CREATE TABLE public.trade_features (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  position_id uuid NOT NULL,
  strategy_id uuid,
  temp_id integer,
  venue text NOT NULL,
  mode text NOT NULL,
  pair text NOT NULL,
  side text NOT NULL DEFAULT 'long',
  phase text NOT NULL,
  seq integer NOT NULL DEFAULT 0,
  at timestamptz NOT NULL DEFAULT now(),
  features jsonb NOT NULL DEFAULT '{}'::jsonb,
  params jsonb,
  outcome jsonb,
  CONSTRAINT trade_features_phase_check CHECK (phase IN ('entry', 'exit')),
  CONSTRAINT trade_features_once UNIQUE (position_id, phase, seq)
);

GRANT SELECT ON public.trade_features TO authenticated;
GRANT ALL ON public.trade_features TO service_role;

ALTER TABLE public.trade_features ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Holders read their own trade features"
ON public.trade_features
FOR SELECT
TO authenticated
USING (auth.uid() = user_id);

CREATE INDEX trade_features_user_at ON public.trade_features (user_id, at DESC);