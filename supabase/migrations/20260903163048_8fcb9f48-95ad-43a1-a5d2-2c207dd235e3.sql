-- 1. Size is a quantity, not a share count. -----------------------------------
ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS size numeric,
  ADD COLUMN IF NOT EXISTS filled_size numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fee_cents numeric NOT NULL DEFAULT 0;

UPDATE public.proposals
SET size = COALESCE(volume, shares::numeric),
    filled_size = CASE
      WHEN venue = 'kraken' AND volume IS NOT NULL AND filled_shares > 0 THEN volume
      ELSE COALESCE(filled_shares, 0)::numeric
    END;

ALTER TABLE public.proposals ALTER COLUMN size SET NOT NULL;
ALTER TABLE public.proposals DROP COLUMN IF EXISTS shares;
ALTER TABLE public.proposals DROP COLUMN IF EXISTS filled_shares;
ALTER TABLE public.proposals DROP COLUMN IF EXISTS volume;

-- 2. Paper is an account. ------------------------------------------------------
CREATE TABLE public.trading_accounts (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('paper','live')),
  starting_balance_cents bigint NOT NULL DEFAULT 1000000,
  fee_rate numeric NOT NULL DEFAULT 0.0026,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, mode)
);

GRANT SELECT, INSERT, UPDATE ON public.trading_accounts TO authenticated;
GRANT ALL ON public.trading_accounts TO service_role;
ALTER TABLE public.trading_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY trading_accounts_select_own ON public.trading_accounts
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY trading_accounts_insert_own ON public.trading_accounts
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY trading_accounts_update_own ON public.trading_accounts
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.update_updated_at_column()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER trading_accounts_updated_at
  BEFORE UPDATE ON public.trading_accounts
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

-- The journal. Append-only: no UPDATE, no DELETE policy, for anyone.
CREATE TABLE public.account_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  mode text NOT NULL CHECK (mode IN ('paper','live')),
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('funding','reset','reserve','release','debit','credit','fee')),
  amount_cents numeric NOT NULL,
  proposal_id uuid REFERENCES public.proposals(id) ON DELETE SET NULL,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX account_entries_user_mode_idx ON public.account_entries (user_id, mode, at);

GRANT SELECT, INSERT ON public.account_entries TO authenticated;
GRANT SELECT, INSERT ON public.account_entries TO service_role;
ALTER TABLE public.account_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY account_entries_select_own ON public.account_entries
  FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY account_entries_insert_own ON public.account_entries
  FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

-- 3. Kraken nonces survive a process. -----------------------------------------
CREATE TABLE public.venue_nonces (
  scope text PRIMARY KEY,
  last_nonce numeric NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.venue_nonces ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.venue_nonces TO service_role;

CREATE OR REPLACE FUNCTION public.next_venue_nonce(_scope text, _floor numeric)
RETURNS numeric
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _next numeric;
BEGIN
  INSERT INTO public.venue_nonces (scope, last_nonce)
  VALUES (_scope, _floor)
  ON CONFLICT (scope) DO UPDATE
    SET last_nonce = GREATEST(public.venue_nonces.last_nonce + 1, _floor),
        updated_at = now()
  RETURNING last_nonce INTO _next;
  RETURN _next;
END;
$$;

REVOKE ALL ON FUNCTION public.next_venue_nonce(text, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.next_venue_nonce(text, numeric) TO service_role;