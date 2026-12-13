-- Bell-scan offerings, learning records, and persona evidence.
-- Service role only. Additive. Rows are not deleted. Nothing here places an order.
-- Offerings stay unarmed. places_orders stays false. Learning records cannot change a gate.

CREATE TABLE IF NOT EXISTS public.think_tank_offerings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_key text NOT NULL,
  slot_key text NOT NULL,
  session text NOT NULL CHECK (session IN ('london', 'new_york')),
  title text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  paper_armed boolean NOT NULL DEFAULT false CHECK (paper_armed = false),
  live_armed boolean NOT NULL DEFAULT false CHECK (live_armed = false),
  places_orders boolean NOT NULL DEFAULT false CHECK (places_orders = false),
  presentation text NOT NULL DEFAULT 'current' CHECK (presentation IN ('current', 'archive')),
  offered_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  timeframe_start timestamptz NOT NULL,
  timeframe_end timestamptz NOT NULL,
  UNIQUE (finding_key, slot_key)
);

CREATE TABLE IF NOT EXISTS public.learning_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_key text NOT NULL,
  role text NOT NULL,
  layer text NOT NULL CHECK (layer IN ('working', 'cycle', 'durable')),
  version integer NOT NULL CHECK (version >= 1),
  body text NOT NULL,
  changes_gate boolean NOT NULL DEFAULT false CHECK (changes_gate = false),
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (finding_key, role, version)
);

CREATE TABLE IF NOT EXISTS public.persona_benchmark_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  axis text NOT NULL CHECK (axis IN ('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9')),
  note text NOT NULL DEFAULT '',
  recorded_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION public.runtime_record_no_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'runtime records are not deleted';
END;
$$;

DROP TRIGGER IF EXISTS think_tank_offerings_no_delete ON public.think_tank_offerings;
CREATE TRIGGER think_tank_offerings_no_delete BEFORE DELETE ON public.think_tank_offerings
  FOR EACH ROW EXECUTE FUNCTION public.runtime_record_no_delete();

DROP TRIGGER IF EXISTS learning_records_no_delete ON public.learning_records;
CREATE TRIGGER learning_records_no_delete BEFORE DELETE ON public.learning_records
  FOR EACH ROW EXECUTE FUNCTION public.runtime_record_no_delete();

DROP TRIGGER IF EXISTS persona_benchmark_evidence_no_delete ON public.persona_benchmark_evidence;
CREATE TRIGGER persona_benchmark_evidence_no_delete BEFORE DELETE ON public.persona_benchmark_evidence
  FOR EACH ROW EXECUTE FUNCTION public.runtime_record_no_delete();

GRANT ALL ON public.think_tank_offerings TO service_role;
GRANT ALL ON public.learning_records TO service_role;
GRANT ALL ON public.persona_benchmark_evidence TO service_role;
REVOKE ALL ON public.think_tank_offerings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.learning_records FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.persona_benchmark_evidence FROM PUBLIC, anon, authenticated;

ALTER TABLE public.think_tank_offerings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.learning_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.persona_benchmark_evidence ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS think_tank_offerings_server_only ON public.think_tank_offerings;
CREATE POLICY think_tank_offerings_server_only ON public.think_tank_offerings
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS learning_records_server_only ON public.learning_records;
CREATE POLICY learning_records_server_only ON public.learning_records
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS persona_benchmark_evidence_server_only ON public.persona_benchmark_evidence;
CREATE POLICY persona_benchmark_evidence_server_only ON public.persona_benchmark_evidence
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
