CREATE TABLE public.signal_sources (
  id text PRIMARY KEY,
  provider text NOT NULL,
  name text NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, UPDATE ON public.signal_sources TO service_role;
ALTER TABLE public.signal_sources ENABLE ROW LEVEL SECURITY;
CREATE POLICY signal_sources_server_only ON public.signal_sources AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

INSERT INTO public.signal_sources (id, provider, name, sort_order) VALUES
  ('optitrade_2_tp_sl', 'optitrade', 'OptiTrade 2.0 TP-SL', 1),
  ('optitrade_2_hwr', 'optitrade', 'OptiTrade 2.0 HWR', 2),
  ('optitrade_2_buy_sell', 'optitrade', 'OptiTrade 2.0 Buy-Sell', 3),
  ('optitrade_v1', 'optitrade', 'OptiTrade V1.0', 4);

CREATE TABLE public.signal_webhook_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key_hash text NOT NULL UNIQUE,
  key_hint text NOT NULL,
  source_id text REFERENCES public.signal_sources(id),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  revoked_by uuid,
  last_used_at timestamptz
);
CREATE INDEX signal_webhook_keys_source_idx ON public.signal_webhook_keys (source_id);
GRANT SELECT, INSERT, UPDATE ON public.signal_webhook_keys TO service_role;
ALTER TABLE public.signal_webhook_keys ENABLE ROW LEVEL SECURITY;
CREATE POLICY signal_webhook_keys_server_only ON public.signal_webhook_keys AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE TABLE public.signal_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  received_at timestamptz NOT NULL DEFAULT now(),
  key_id uuid REFERENCES public.signal_webhook_keys(id),
  source_id text REFERENCES public.signal_sources(id),
  status text NOT NULL CHECK (status IN ('accepted', 'rejected', 'quarantined', 'duplicate')),
  reason text NOT NULL,
  content_type text,
  body_bytes integer NOT NULL DEFAULT 0 CHECK (body_bytes >= 0),
  raw_body text,
  fingerprint text UNIQUE,
  symbol text,
  exchange text,
  timeframe text,
  direction text,
  event_type text,
  signal_at timestamptz,
  fields jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX signal_events_received_idx ON public.signal_events (received_at DESC);
CREATE INDEX signal_events_key_received_idx ON public.signal_events (key_id, received_at DESC);
CREATE INDEX signal_events_status_idx ON public.signal_events (status, received_at DESC);
CREATE INDEX signal_events_source_idx ON public.signal_events (source_id);
-- Append-only: the server may add and read, never change or remove.
GRANT SELECT, INSERT ON public.signal_events TO service_role;
ALTER TABLE public.signal_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY signal_events_server_only ON public.signal_events AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

ALTER TABLE public.trade_ideas DROP CONSTRAINT trade_ideas_source_type_check;
ALTER TABLE public.trade_ideas ADD CONSTRAINT trade_ideas_source_type_check
  CHECK (source_type = ANY (ARRAY['desk_rule'::text, 'scan'::text, 'playbook'::text, 'upload'::text, 'tournament'::text, 'optitrade'::text]));