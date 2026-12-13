-- Versioned learning records. Append-only and service-role only.
-- A record is application data. It does not change a strategy or place an order.

CREATE TABLE IF NOT EXISTS public.learning_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN (
    'researcher', 'fact_checker', 'qc', 'chief_of_staff',
    'senior_technical_analyst_1', 'senior_technical_advisor'
  )),
  layer text NOT NULL CHECK (layer IN ('working', 'episodic', 'semantic')),
  version integer NOT NULL CHECK (version > 0),
  kind text NOT NULL CHECK (kind IN ('cycle_verdict', 'closed_trade')),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
  source_ref text NOT NULL CHECK (length(source_ref) BETWEEN 1 AND 200),
  recorded_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (role, layer, source_ref, version)
);

GRANT ALL ON public.learning_records TO service_role;
REVOKE ALL ON public.learning_records FROM PUBLIC, anon, authenticated;
ALTER TABLE public.learning_records ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS learning_records_server_only ON public.learning_records;
CREATE POLICY learning_records_server_only ON public.learning_records
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.learning_records_append_only() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'learning records are append-only';
END;
$$;

DROP TRIGGER IF EXISTS learning_records_no_update ON public.learning_records;
CREATE TRIGGER learning_records_no_update
  BEFORE UPDATE OR DELETE ON public.learning_records
  FOR EACH ROW EXECUTE FUNCTION public.learning_records_append_only();
