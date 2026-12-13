-- Persona evidence for A1–A9. Append-only, service role only.
-- Counts are evidence. No pass mark or weight is stored.

CREATE TABLE IF NOT EXISTS public.persona_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  axis text NOT NULL CHECK (axis IN ('A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'A9')),
  observed_at timestamptz NOT NULL,
  supported boolean NOT NULL,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.persona_evidence TO service_role;
REVOKE ALL ON public.persona_evidence FROM PUBLIC, anon, authenticated;
ALTER TABLE public.persona_evidence ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS persona_evidence_server_only ON public.persona_evidence;
CREATE POLICY persona_evidence_server_only ON public.persona_evidence
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

CREATE OR REPLACE FUNCTION public.persona_evidence_append_only() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'persona evidence is append-only';
END;
$$;

DROP TRIGGER IF EXISTS persona_evidence_no_update ON public.persona_evidence;
CREATE TRIGGER persona_evidence_no_update
  BEFORE UPDATE OR DELETE ON public.persona_evidence
  FOR EACH ROW EXECUTE FUNCTION public.persona_evidence_append_only();
