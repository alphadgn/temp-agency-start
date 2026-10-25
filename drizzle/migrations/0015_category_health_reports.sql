CREATE TABLE public.category_health_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_at timestamptz NOT NULL DEFAULT now(),
  category text NOT NULL,
  user_id uuid NOT NULL,
  strategy_ref text NOT NULL,
  strategy_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('healthy','watch','failing')),
  numbers jsonb NOT NULL DEFAULT '{}'::jsonb,
  reasons jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX category_health_reports_cat_run ON public.category_health_reports (category, run_at DESC);
CREATE INDEX category_health_reports_user_run ON public.category_health_reports (user_id, run_at DESC);
GRANT ALL ON public.category_health_reports TO service_role;
ALTER TABLE public.category_health_reports ENABLE ROW LEVEL SECURITY;
CREATE POLICY category_health_reports_server_only ON public.category_health_reports AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
COMMENT ON TABLE public.category_health_reports IS 'Category health agent output. Server-only: read through server functions with owner or staff checks.';