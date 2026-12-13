CREATE TABLE public.trade_ideas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  source_type text NOT NULL CHECK (source_type IN ('desk_rule','scan','playbook','upload','tournament')),
  source_ref text NOT NULL,
  mode text NOT NULL CHECK (mode IN ('research','paper','live')),
  venue text NOT NULL,
  instrument text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('long','short')),
  strategy_id uuid,
  strategy_version integer,
  timeframe text,
  order_type text,
  entry_low numeric CHECK (entry_low IS NULL OR entry_low > 0),
  entry_high numeric CHECK (entry_high IS NULL OR entry_high > 0),
  stop numeric CHECK (stop IS NULL OR stop > 0),
  targets jsonb NOT NULL DEFAULT '[]'::jsonb,
  risk_reward numeric,
  sizing jsonb NOT NULL DEFAULT '{}'::jsonb,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  assumptions jsonb NOT NULL DEFAULT '{}'::jsonb,
  confidence text,
  confidence_meaning text,
  validation jsonb NOT NULL DEFAULT '[]'::jsonb,
  invalidation text,
  expires_at timestamptz,
  state text NOT NULL CHECK (state IN ('candidate','incomplete','rejected','validated','proposed','expired','executed')),
  state_reason text,
  content_hash text NOT NULL,
  window_key text NOT NULL,
  dedupe_key text NOT NULL UNIQUE,
  supersedes_id uuid REFERENCES public.trade_ideas(id),
  grants_authority boolean NOT NULL DEFAULT false CHECK (grants_authority = false),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.trade_ideas IS 'One canonical shape for every trade idea. A row never carries trading authority and never places an order.';

CREATE INDEX trade_ideas_user_created_idx ON public.trade_ideas (user_id, created_at DESC);
CREATE INDEX trade_ideas_state_expires_idx ON public.trade_ideas (state, expires_at);
CREATE INDEX trade_ideas_supersedes_idx ON public.trade_ideas (supersedes_id);

REVOKE ALL ON public.trade_ideas FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.trade_ideas TO authenticated;
GRANT ALL ON public.trade_ideas TO service_role;

ALTER TABLE public.trade_ideas ENABLE ROW LEVEL SECURITY;

CREATE POLICY trade_ideas_owner_read ON public.trade_ideas
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

CREATE TRIGGER trade_ideas_set_updated_at BEFORE UPDATE ON public.trade_ideas
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

CREATE TABLE public.scan_run_attempts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_key text NOT NULL,
  attempt integer NOT NULL CHECK (attempt > 0),
  trigger text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','complete','partial','failed','abandoned')),
  assets_done integer NOT NULL DEFAULT 0,
  assets_total integer NOT NULL DEFAULT 0,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (slot_key, attempt)
);

COMMENT ON TABLE public.scan_run_attempts IS 'Ledger of market scan attempts. One open attempt per slot. Never places an order.';

CREATE UNIQUE INDEX scan_run_attempts_one_running ON public.scan_run_attempts (slot_key) WHERE finished_at IS NULL;

REVOKE ALL ON public.scan_run_attempts FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.scan_run_attempts TO service_role;

ALTER TABLE public.scan_run_attempts ENABLE ROW LEVEL SECURITY;

CREATE POLICY scan_run_attempts_server_only ON public.scan_run_attempts
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);