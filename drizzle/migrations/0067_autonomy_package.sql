-- Bell-scan offerings, versioned learning, and persona evidence.
-- Service role only. These rows never arm a strategy and never place an order.
-- Additive. Existing paper files stay paper-only.

CREATE TABLE IF NOT EXISTS public.strategy_presentations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_key text NOT NULL,
  title text NOT NULL,
  timeframe_minutes integer NOT NULL CHECK (timeframe_minutes > 0),
  bell_slot text NOT NULL,
  disposition text NOT NULL CHECK (disposition IN ('current', 'archive', 'historical')),
  offered_at timestamptz NOT NULL,
  archived_at timestamptz,
  armed boolean NOT NULL DEFAULT false CHECK (armed = false),
  places_orders boolean NOT NULL DEFAULT false CHECK (places_orders = false),
  paper_filed boolean NOT NULL DEFAULT true,
  live_presentation boolean NOT NULL DEFAULT true,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.learning_records (
  id text PRIMARY KEY,
  role text NOT NULL,
  layer text NOT NULL CHECK (layer IN ('working', 'episodic', 'semantic')),
  version integer NOT NULL CHECK (version >= 1),
  body text NOT NULL,
  source text NOT NULL CHECK (source IN ('closed_trade', 'cycle_verdict')),
  supersedes text,
  recorded_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.persona_benchmark_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  axis text NOT NULL,
  source text NOT NULL CHECK (source IN ('closed_trade', 'cycle_verdict')),
  observed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.strategy_presentations TO service_role;
GRANT ALL ON public.learning_records TO service_role;
GRANT ALL ON public.persona_benchmark_evidence TO service_role;
REVOKE ALL ON public.strategy_presentations FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.learning_records FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.persona_benchmark_evidence FROM PUBLIC, anon, authenticated;

ALTER TABLE public.strategy_presentations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.persona_benchmark_evidence ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS strategy_presentations_server_only ON public.strategy_presentations;
CREATE POLICY strategy_presentations_server_only ON public.strategy_presentations
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS learning_records_server_only ON public.learning_records;
CREATE POLICY learning_records_server_only ON public.learning_records
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS persona_benchmark_evidence_server_only ON public.persona_benchmark_evidence;
CREATE POLICY persona_benchmark_evidence_server_only ON public.persona_benchmark_evidence
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
