-- Kalshi credentials: encrypted at rest by the server, never readable by the browser.
CREATE TABLE public.kalshi_credentials (
  user_id uuid PRIMARY KEY,
  key_id text NOT NULL,
  private_key_enc text NOT NULL,
  key_type text NOT NULL CHECK (key_type IN ('rsa', 'ed25519')),
  account_label text NOT NULL DEFAULT 'Kalshi',
  perps_enabled boolean,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.kalshi_credentials TO service_role;
ALTER TABLE public.kalshi_credentials ENABLE ROW LEVEL SECURITY;

-- Kalshi Perps settings per asset group, written only by the server after validation.
CREATE TABLE public.perps_strategies (
  user_id uuid NOT NULL,
  group_id text NOT NULL,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, group_id)
);
GRANT SELECT ON public.perps_strategies TO authenticated;
GRANT ALL ON public.perps_strategies TO service_role;
ALTER TABLE public.perps_strategies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Holders read their own perps settings" ON public.perps_strategies
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- Backtests: simulations over stored candles, kept apart from real and paper records.
CREATE TABLE public.backtests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('short', 'kalshi_perps')),
  scope text NOT NULL,
  params_hash text NOT NULL,
  params jsonb NOT NULL,
  result jsonb NOT NULL,
  candles_from timestamptz,
  candles_to timestamptz,
  computed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (kind, scope, params_hash)
);
GRANT SELECT ON public.backtests TO authenticated;
GRANT ALL ON public.backtests TO service_role;
ALTER TABLE public.backtests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Signed-in holders read backtests" ON public.backtests
  FOR SELECT TO authenticated USING (true);

-- Older hourly history for backtests comes from Coinbase's public candles.
ALTER TABLE public.candles DROP CONSTRAINT candles_source_check;
ALTER TABLE public.candles ADD CONSTRAINT candles_source_check CHECK (source IN ('ohlc', 'trades', 'coinbase'));
