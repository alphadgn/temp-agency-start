CREATE TABLE public.ai_model_checks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checked_at timestamptz NOT NULL DEFAULT now(),
  configured_model text NOT NULL,
  active_model text NOT NULL,
  latest_model text,
  configured_served boolean,
  catalog jsonb NOT NULL DEFAULT '[]'::jsonb,
  error text
);
CREATE INDEX ai_model_checks_checked_idx ON public.ai_model_checks (checked_at DESC);
GRANT SELECT, INSERT ON public.ai_model_checks TO service_role;
ALTER TABLE public.ai_model_checks ENABLE ROW LEVEL SECURITY;
CREATE POLICY ai_model_checks_server_only ON public.ai_model_checks AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
ALTER POLICY roadmap_progress_owner_read ON public.roadmap_progress USING ((select auth.uid()) = user_id);