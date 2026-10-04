CREATE TABLE IF NOT EXISTS public.robinhood_credentials (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  connection text NOT NULL DEFAULT 'api_key',
  account_label text NOT NULL,
  api_key text,
  api_secret_enc text,
  oauth_access_enc text,
  oauth_refresh_enc text,
  oauth_expires_at timestamptz,
  can_trade boolean NOT NULL DEFAULT false,
  symbol_allowlist text[],
  created_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.robinhood_credentials FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.robinhood_credentials TO service_role;
ALTER TABLE public.robinhood_credentials ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS live_enabled boolean NOT NULL DEFAULT false;

ALTER PUBLICATION supabase_realtime ADD TABLE public.employment_events;