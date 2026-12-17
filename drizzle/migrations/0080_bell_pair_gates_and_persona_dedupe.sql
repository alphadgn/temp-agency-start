-- Per-pair bell gate outcomes and deduped persona evidence.
-- Additive. Rows are not deleted. Nothing here places an order.

CREATE TABLE IF NOT EXISTS public.bell_pair_gates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_key text NOT NULL,
  asset text NOT NULL,
  pair text NOT NULL,
  research_ran boolean NOT NULL DEFAULT false,
  fact_action text CHECK (fact_action IS NULL OR fact_action IN ('keep', 'correct', 'unverified')),
  qc_verdict text CHECK (qc_verdict IS NULL OR qc_verdict IN ('pass', 'fail')),
  intern_ran boolean NOT NULL DEFAULT false,
  sizing_applied boolean NOT NULL DEFAULT false,
  cleared jsonb,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (slot_key, asset)
);

DROP TRIGGER IF EXISTS bell_pair_gates_no_delete ON public.bell_pair_gates;
CREATE TRIGGER bell_pair_gates_no_delete BEFORE DELETE ON public.bell_pair_gates
  FOR EACH ROW EXECUTE FUNCTION public.runtime_record_no_delete();

GRANT ALL ON public.bell_pair_gates TO service_role;
REVOKE ALL ON public.bell_pair_gates FROM PUBLIC, anon, authenticated;

ALTER TABLE public.bell_pair_gates ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS bell_pair_gates_server_only ON public.bell_pair_gates;
CREATE POLICY bell_pair_gates_server_only ON public.bell_pair_gates
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

ALTER TABLE public.persona_benchmark_evidence
  ADD COLUMN IF NOT EXISTS event_key text;

CREATE UNIQUE INDEX IF NOT EXISTS persona_benchmark_evidence_axis_event_key
  ON public.persona_benchmark_evidence (axis, event_key);
