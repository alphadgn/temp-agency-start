ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS rule_index integer;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS trading_enabled boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.trading_credentials (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  polygon_address text NOT NULL,
  encrypted_key text NOT NULL,
  key_iv text NOT NULL,
  key_tag text NOT NULL,
  clob_api_key text,
  clob_secret_enc text,
  clob_passphrase_enc text,
  signature_type integer NOT NULL DEFAULT 0,
  funder_address text,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.trading_credentials TO service_role;

ALTER TABLE public.trading_credentials ENABLE ROW LEVEL SECURITY;