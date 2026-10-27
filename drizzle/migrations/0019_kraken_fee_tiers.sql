CREATE TABLE public.kraken_fee_tiers (
  user_id uuid PRIMARY KEY,
  taker_pct jsonb NOT NULL DEFAULT '{}'::jsonb,
  maker_pct jsonb NOT NULL DEFAULT '{}'::jsonb,
  volume_30d numeric,
  read_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.kraken_fee_tiers FROM anon, authenticated;
GRANT ALL ON public.kraken_fee_tiers TO service_role;
ALTER TABLE public.kraken_fee_tiers ENABLE ROW LEVEL SECURITY;