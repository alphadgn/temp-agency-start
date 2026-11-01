-- Paper tournament and Playbook. Server code writes every row with the
-- service role; a holder can only read their own rows. Nothing is deleted.

CREATE TABLE public.paper_accounts (
  user_id uuid PRIMARY KEY,
  starting_usd numeric NOT NULL DEFAULT 10000 CHECK (starting_usd > 0),
  reserve_usd numeric NOT NULL DEFAULT 0 CHECK (reserve_usd >= 0),
  started_at timestamptz NOT NULL DEFAULT now(),
  last_tick_at timestamptz,
  tick_lease_until timestamptz,
  last_kalshi_at timestamptz,
  last_retune_at timestamptz,
  last_recheck_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.paper_accounts TO authenticated;
GRANT ALL ON public.paper_accounts TO service_role;
ALTER TABLE public.paper_accounts ENABLE ROW LEVEL SECURITY;
CREATE POLICY paper_accounts_owner_read ON public.paper_accounts FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.paper_tournament_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  slot text NOT NULL,
  name text NOT NULL,
  strategy text NOT NULL CHECK (strategy IN ('reentry','pullback','hedge','kalshi_model')),
  venue text NOT NULL CHECK (venue IN ('kraken','kalshi')),
  category text NOT NULL CHECK (category IN ('crypto','prediction')),
  origin text NOT NULL CHECK (origin IN ('initial','challenger','retune','playbook')),
  config jsonb NOT NULL,
  config_key text NOT NULL,
  source_ref text,
  initial_budget_usd numeric NOT NULL CHECK (initial_budget_usd >= 0),
  budget_usd numeric NOT NULL CHECK (budget_usd >= 0),
  stake_usd numeric NOT NULL CHECK (stake_usd > 0),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','retired')),
  started_at timestamptz NOT NULL DEFAULT now(),
  retired_at timestamptz,
  retired_reason text,
  replaces uuid,
  replaced_by uuid,
  playbook_entry_id uuid,
  state jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, strategy, config_key)
);
CREATE INDEX paper_tournament_candidates_user_idx ON public.paper_tournament_candidates (user_id, status);
GRANT SELECT ON public.paper_tournament_candidates TO authenticated;
GRANT ALL ON public.paper_tournament_candidates TO service_role;
ALTER TABLE public.paper_tournament_candidates ENABLE ROW LEVEL SECURITY;
CREATE POLICY paper_tournament_candidates_owner_read ON public.paper_tournament_candidates FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.paper_tournament_trades (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  candidate_id uuid NOT NULL REFERENCES public.paper_tournament_candidates(id),
  playbook_entry_id uuid,
  venue text NOT NULL CHECK (venue IN ('kraken','kalshi')),
  instrument text NOT NULL,
  side text NOT NULL DEFAULT 'long' CHECK (side IN ('long','yes','no')),
  status text NOT NULL CHECK (status IN ('pending','open','closed','missed')),
  signal_at timestamptz NOT NULL,
  placed_at timestamptz NOT NULL,
  cancel_at timestamptz,
  limit_price numeric,
  opened_at timestamptz,
  entry_price numeric,
  qty numeric,
  cost_usd numeric,
  entry_fee_usd numeric,
  stop_price numeric,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  high_water numeric,
  closes_at timestamptz,
  closed_at timestamptz,
  exit_price numeric,
  exit_fee_usd numeric,
  net_usd numeric,
  exit_reason text,
  entry_fill jsonb,
  exit_fill jsonb,
  features jsonb,
  checked_through timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX paper_tournament_trades_one_open ON public.paper_tournament_trades (candidate_id, instrument) WHERE status IN ('pending','open');
CREATE INDEX paper_tournament_trades_user_idx ON public.paper_tournament_trades (user_id, status, closed_at);
GRANT SELECT ON public.paper_tournament_trades TO authenticated;
GRANT ALL ON public.paper_tournament_trades TO service_role;
ALTER TABLE public.paper_tournament_trades ENABLE ROW LEVEL SECURITY;
CREATE POLICY paper_tournament_trades_owner_read ON public.paper_tournament_trades FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.paper_tournament_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('started','allocated','retired','replaced','challenger','retuned','promoted','returned','note')),
  candidate_id uuid,
  detail text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX paper_tournament_log_user_idx ON public.paper_tournament_log (user_id, at DESC);
GRANT SELECT ON public.paper_tournament_log TO authenticated;
GRANT ALL ON public.paper_tournament_log TO service_role;
ALTER TABLE public.paper_tournament_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY paper_tournament_log_owner_read ON public.paper_tournament_log FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.playbook_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  entry_key text NOT NULL,
  name text NOT NULL,
  strategy text NOT NULL,
  venue text NOT NULL,
  category text NOT NULL,
  asset text NOT NULL,
  timeframe_minutes integer,
  source_kind text NOT NULL CHECK (source_kind IN ('tournament','backtest','entry_model')),
  source_ref text,
  source_candidate_id uuid,
  conditions jsonb NOT NULL,
  exits jsonb NOT NULL,
  sizing jsonb NOT NULL,
  evidence jsonb NOT NULL,
  version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','watch','removed')),
  consecutive_fails integer NOT NULL DEFAULT 0,
  passed_at timestamptz NOT NULL,
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  status_reason text,
  last_checked_at timestamptz,
  last_match_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, entry_key)
);
GRANT SELECT ON public.playbook_entries TO authenticated;
GRANT ALL ON public.playbook_entries TO service_role;
ALTER TABLE public.playbook_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY playbook_entries_owner_read ON public.playbook_entries FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.playbook_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  entry_id uuid NOT NULL REFERENCES public.playbook_entries(id),
  at timestamptz NOT NULL DEFAULT now(),
  verdict text NOT NULL CHECK (verdict IN ('pass','fail','insufficient')),
  status_before text NOT NULL,
  status_after text NOT NULL,
  metrics jsonb NOT NULL DEFAULT '{}'::jsonb,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX playbook_checks_entry_idx ON public.playbook_checks (entry_id, at DESC);
GRANT SELECT ON public.playbook_checks TO authenticated;
GRANT ALL ON public.playbook_checks TO service_role;
ALTER TABLE public.playbook_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY playbook_checks_owner_read ON public.playbook_checks FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.playbook_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  entry_id uuid NOT NULL REFERENCES public.playbook_entries(id),
  at timestamptz NOT NULL DEFAULT now(),
  signal_at timestamptz NOT NULL,
  asset text NOT NULL,
  venue text NOT NULL,
  why jsonb NOT NULL DEFAULT '[]'::jsonb,
  conditions jsonb NOT NULL DEFAULT '{}'::jsonb,
  paper_trade_id uuid,
  paper_detail text,
  live_action text NOT NULL CHECK (live_action IN ('proposed','skipped')),
  live_detail text NOT NULL,
  UNIQUE (entry_id, signal_at, asset)
);
CREATE INDEX playbook_signals_user_idx ON public.playbook_signals (user_id, at DESC);
GRANT SELECT ON public.playbook_signals TO authenticated;
GRANT ALL ON public.playbook_signals TO service_role;
ALTER TABLE public.playbook_signals ENABLE ROW LEVEL SECURITY;
CREATE POLICY playbook_signals_owner_read ON public.playbook_signals FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- Nothing is ever deleted; logs, checks and signals are append-only.
CREATE OR REPLACE FUNCTION public.tournament_no_delete()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'rows in % are never deleted', TG_TABLE_NAME;
END;
$$;
CREATE OR REPLACE FUNCTION public.tournament_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'rows in % are append-only', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER paper_accounts_no_delete BEFORE DELETE ON public.paper_accounts FOR EACH ROW EXECUTE FUNCTION public.tournament_no_delete();
CREATE TRIGGER paper_tournament_candidates_no_delete BEFORE DELETE ON public.paper_tournament_candidates FOR EACH ROW EXECUTE FUNCTION public.tournament_no_delete();
CREATE TRIGGER paper_tournament_trades_no_delete BEFORE DELETE ON public.paper_tournament_trades FOR EACH ROW EXECUTE FUNCTION public.tournament_no_delete();
CREATE TRIGGER playbook_entries_no_delete BEFORE DELETE ON public.playbook_entries FOR EACH ROW EXECUTE FUNCTION public.tournament_no_delete();
CREATE TRIGGER paper_tournament_log_append_only BEFORE UPDATE OR DELETE ON public.paper_tournament_log FOR EACH ROW EXECUTE FUNCTION public.tournament_append_only();
CREATE TRIGGER playbook_checks_append_only BEFORE UPDATE OR DELETE ON public.playbook_checks FOR EACH ROW EXECUTE FUNCTION public.tournament_append_only();
CREATE TRIGGER playbook_signals_append_only BEFORE UPDATE OR DELETE ON public.playbook_signals FOR EACH ROW EXECUTE FUNCTION public.tournament_append_only();