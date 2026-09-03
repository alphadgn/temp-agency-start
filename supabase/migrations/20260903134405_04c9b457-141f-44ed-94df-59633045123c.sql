CREATE TABLE IF NOT EXISTS public.kraken_credentials (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  connection text NOT NULL DEFAULT 'api_key',
  account_label text NOT NULL,
  api_key text,
  api_secret_enc text,
  oauth_access_enc text,
  oauth_refresh_enc text,
  oauth_expires_at timestamptz,
  can_trade boolean NOT NULL DEFAULT false,
  pair_allowlist text[],
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.kraken_credentials TO service_role;
ALTER TABLE public.kraken_credentials ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS venue text NOT NULL DEFAULT 'polymarket',
  ADD COLUMN IF NOT EXISTS pair text,
  ADD COLUMN IF NOT EXISTS volume numeric,
  ADD COLUMN IF NOT EXISTS userref bigint,
  ADD COLUMN IF NOT EXISTS venue_order_id text;

CREATE INDEX IF NOT EXISTS proposals_venue_idx ON public.proposals (user_id, venue, state);