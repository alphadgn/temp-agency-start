CREATE TABLE public.kill_switch_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  via text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  venues jsonb NOT NULL DEFAULT '{}'::jsonb,
  overall text
);
REVOKE ALL ON public.kill_switch_runs FROM anon, authenticated;
GRANT ALL ON public.kill_switch_runs TO service_role;
ALTER TABLE public.kill_switch_runs ENABLE ROW LEVEL SECURITY;
CREATE INDEX kill_switch_runs_user_started ON public.kill_switch_runs (user_id, started_at DESC);