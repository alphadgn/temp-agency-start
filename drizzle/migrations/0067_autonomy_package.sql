-- Autonomy package. Additive columns and server-only records.
-- A filed setup stays unarmed and its execution mode stays paper.
-- Persona evidence has no score column. Learning rows are append-only.
-- Bell wakes replace the 00:00/06:00/12:00/18:00 UTC cycle. No order path.

ALTER TABLE public.think_tank_strategy_files
  ADD COLUMN IF NOT EXISTS offer_paper boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS offer_live boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS presentation text NOT NULL DEFAULT 'current',
  ADD COLUMN IF NOT EXISTS timeframe text NOT NULL DEFAULT '4h',
  ADD COLUMN IF NOT EXISTS bell text,
  ADD COLUMN IF NOT EXISTS presented_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE public.think_tank_strategy_files DROP CONSTRAINT IF EXISTS think_tank_strategy_files_presentation_check;
ALTER TABLE public.think_tank_strategy_files
  ADD CONSTRAINT think_tank_strategy_files_presentation_check
  CHECK (presentation IN ('current', 'archive', 'historical'));

CREATE TABLE IF NOT EXISTS public.persona_benchmark_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  axis text NOT NULL CHECK (axis IN ('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9')),
  source text NOT NULL CHECK (source IN ('closed_trade', 'cycle_verdict')),
  source_id text,
  observed_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT ON public.persona_benchmark_evidence TO service_role;
REVOKE ALL ON public.persona_benchmark_evidence FROM PUBLIC, anon, authenticated;
ALTER TABLE public.persona_benchmark_evidence ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS persona_benchmark_evidence_server_only ON public.persona_benchmark_evidence;
CREATE POLICY persona_benchmark_evidence_server_only ON public.persona_benchmark_evidence
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
DROP TRIGGER IF EXISTS persona_benchmark_evidence_append_only ON public.persona_benchmark_evidence;
CREATE TRIGGER persona_benchmark_evidence_append_only
  BEFORE UPDATE OR DELETE ON public.persona_benchmark_evidence
  FOR EACH ROW EXECUTE FUNCTION public.v14_append_only();

CREATE TABLE IF NOT EXISTS public.learning_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL,
  layer text NOT NULL CHECK (layer IN ('working', 'episodic', 'semantic')),
  version integer NOT NULL CHECK (version >= 1),
  source text NOT NULL CHECK (source IN ('closed_trade', 'cycle_verdict')),
  source_id text,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (role, layer, source, source_id, version)
);

GRANT SELECT, INSERT ON public.learning_records TO service_role;
REVOKE ALL ON public.learning_records FROM PUBLIC, anon, authenticated;
ALTER TABLE public.learning_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS learning_records_server_only ON public.learning_records;
CREATE POLICY learning_records_server_only ON public.learning_records
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
DROP TRIGGER IF EXISTS learning_records_append_only ON public.learning_records;
CREATE TRIGGER learning_records_append_only
  BEFORE UPDATE OR DELETE ON public.learning_records
  FOR EACH ROW EXECUTE FUNCTION public.v14_append_only();

-- Reschedule the listener off the four UTC hours. The route ignores a fire
-- that is not the Eastern bell's listener minute or scan minute.
DO $$
DECLARE
  existing bigint;
BEGIN
  SELECT jobid INTO existing FROM cron.job WHERE jobname = 'temp-agency-chief-of-staff-relay';
  IF existing IS NOT NULL THEN
    PERFORM cron.unschedule(existing);
  END IF;
EXCEPTION WHEN undefined_table THEN
  NULL;
END $$;

SELECT cron.schedule(
  'temp-agency-bell-london',
  '48,50 6,7 * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/chief-of-staff-relay',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);

SELECT cron.schedule(
  'temp-agency-bell-new-york',
  '18,20 13,14 * * *',
  $$
  SELECT net.http_post(
    url := 'https://temp-agency-start.lovable.app/api/public/cron/chief-of-staff-relay',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (SELECT value FROM public.service_config WHERE key = 'cron_token')
    ),
    body := '{}'::jsonb
  );
  $$
);
