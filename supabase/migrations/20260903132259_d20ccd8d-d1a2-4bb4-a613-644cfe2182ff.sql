CREATE TABLE public.wallet_links (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  address text NOT NULL,
  chain_id integer NOT NULL DEFAULT 4663,
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, address)
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.wallet_links TO authenticated;
GRANT ALL ON public.wallet_links TO service_role;
ALTER TABLE public.wallet_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY wallet_links_all_own ON public.wallet_links FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  temp_id integer NOT NULL,
  job text NOT NULL,
  venue text NOT NULL DEFAULT 'polymarket',
  mode text NOT NULL DEFAULT 'paper',
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX assignments_one_active_per_temp
  ON public.assignments (user_id, temp_id) WHERE active;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.assignments TO authenticated;
GRANT ALL ON public.assignments TO service_role;
ALTER TABLE public.assignments ENABLE ROW LEVEL SECURITY;
CREATE POLICY assignments_all_own ON public.assignments FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.automation_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  interval_minutes integer NOT NULL DEFAULT 30,
  mode text NOT NULL DEFAULT 'paper',
  last_run_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.automation_settings TO authenticated;
GRANT ALL ON public.automation_settings TO service_role;
ALTER TABLE public.automation_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY automation_settings_all_own ON public.automation_settings FOR ALL TO authenticated
  USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);