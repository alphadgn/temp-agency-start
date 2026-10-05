CREATE TABLE public.agency_plans (
  user_id uuid PRIMARY KEY,
  plan jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.agency_plans FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.agency_plans TO authenticated;
GRANT ALL ON public.agency_plans TO service_role;
ALTER TABLE public.agency_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY agency_plans_select_own ON public.agency_plans FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE TRIGGER agency_plans_updated_at BEFORE UPDATE ON public.agency_plans FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();