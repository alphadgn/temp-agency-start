-- Top-20 scan packets, the private strategy knowledge base, and the 4h
-- market snapshot. Additive only. Same access as migration 0046:
-- service_role reads and writes; anon and authenticated are denied.
-- SUPER ADMIN reaches these tables only through a server function that
-- checks the role, then uses the service role. No holder policy, no public grant.
-- The snapshot is not the candle store.

CREATE TABLE public.strategy_knowledge (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  venue text NOT NULL,
  coin text NOT NULL DEFAULT '',
  trading_type text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'researched')),
  terminology text NOT NULL DEFAULT '',
  mechanics text NOT NULL DEFAULT '',
  setups_that_work text NOT NULL DEFAULT '',
  failure_patterns text NOT NULL DEFAULT '',
  sources jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (venue, coin, trading_type)
);
GRANT ALL ON public.strategy_knowledge TO service_role;
REVOKE ALL ON public.strategy_knowledge FROM PUBLIC, anon, authenticated;
ALTER TABLE public.strategy_knowledge ENABLE ROW LEVEL SECURITY;
CREATE POLICY strategy_knowledge_server_only ON public.strategy_knowledge AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.market_data_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id text NOT NULL,
  asset text NOT NULL,
  pair text NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  price numeric,
  bid numeric,
  ask numeric,
  spread_pct numeric,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  UNIQUE (run_id, asset)
);
CREATE INDEX market_data_snapshots_recent ON public.market_data_snapshots (captured_at DESC);
GRANT ALL ON public.market_data_snapshots TO service_role;
REVOKE ALL ON public.market_data_snapshots FROM PUBLIC, anon, authenticated;
ALTER TABLE public.market_data_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY market_data_snapshots_server_only ON public.market_data_snapshots AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.scan_research_packets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id text NOT NULL,
  asset text NOT NULL,
  pair text NOT NULL,
  researcher_status text NOT NULL CHECK (researcher_status IN ('passed', 'blocked', 'waiting')),
  fact_check_status text NOT NULL CHECK (fact_check_status IN ('passed', 'blocked', 'waiting')),
  qc_status text NOT NULL CHECK (qc_status IN ('passed', 'failed_recheck', 'retired')),
  qc_recheck_fails integer NOT NULL DEFAULT 0 CHECK (qc_recheck_fails >= 0),
  base_passed boolean NOT NULL DEFAULT false,
  setup boolean NOT NULL DEFAULT false,
  checklist jsonb NOT NULL DEFAULT '{}'::jsonb,
  deep_check jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, asset)
);
CREATE INDEX scan_research_packets_asset_recent ON public.scan_research_packets (asset, created_at DESC);
GRANT ALL ON public.scan_research_packets TO service_role;
REVOKE ALL ON public.scan_research_packets FROM PUBLIC, anon, authenticated;
ALTER TABLE public.scan_research_packets ENABLE ROW LEVEL SECURITY;
CREATE POLICY scan_research_packets_server_only ON public.scan_research_packets AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

INSERT INTO public.strategy_knowledge (venue, coin, trading_type, status)
VALUES
  ('kraken', '', 'spot', 'pending'),
  ('kraken', '', 'margin', 'pending'),
  ('robinhood', '', 'stocks', 'pending'),
  ('robinhood', '', 'options', 'pending'),
  ('kalshi', '', 'event', 'pending')
ON CONFLICT (venue, coin, trading_type) DO NOTHING;

-- A new holder setup queues a pending research row. A failure here must not
-- roll back the setup. Rules match topicFromSetup in src/domain/knowledge-base.ts.
CREATE OR REPLACE FUNCTION public.strategy_knowledge_on_setup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_asset text;
  v_wallet_type text;
  v_venue text;
  v_type text;
  v_coin text;
BEGIN
  v_asset := btrim(COALESCE(NEW.config #>> '{limits,asset}', NEW.config #>> '{wallet,asset}', NEW.config ->> 'asset', ''));
  v_wallet_type := btrim(COALESCE(NEW.config #>> '{wallet,type}', ''));
  IF NEW.source = 'kraken' OR NEW.source = 'robinhood' THEN
    v_venue := NEW.source;
    v_type := 'spot';
    v_coin := v_asset;
  ELSIF NEW.source = 'kalshi' THEN
    v_venue := 'kalshi';
    v_type := 'event';
    v_coin := v_asset;
  ELSIF NEW.source = 'user' AND v_wallet_type <> '' THEN
    v_venue := 'wallet';
    v_type := v_wallet_type;
    v_coin := v_asset;
  ELSE
    RETURN NEW;
  END IF;
  INSERT INTO public.strategy_knowledge (venue, coin, trading_type, status)
  VALUES (v_venue, COALESCE(v_coin, ''), v_type, 'pending')
  ON CONFLICT (venue, coin, trading_type) DO NOTHING;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.strategy_knowledge_on_setup() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.strategy_knowledge_on_setup() TO service_role;

CREATE TRIGGER strategy_knowledge_on_setup
  AFTER INSERT OR UPDATE OF source, config ON public.holder_strategy_setups
  FOR EACH ROW
  EXECUTE FUNCTION public.strategy_knowledge_on_setup();
