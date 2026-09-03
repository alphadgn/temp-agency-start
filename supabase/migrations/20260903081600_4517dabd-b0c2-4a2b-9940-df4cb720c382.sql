CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email text NOT NULL,
  approval_email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "profiles_select_own" ON public.profiles FOR SELECT TO authenticated USING (auth.uid() = id);
CREATE POLICY "profiles_insert_own" ON public.profiles FOR INSERT TO authenticated WITH CHECK (auth.uid() = id);
CREATE POLICY "profiles_update_own" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, email, approval_email)
  VALUES (NEW.id, COALESCE(NEW.email, ''), COALESCE(NEW.email, ''))
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

CREATE TRIGGER on_auth_user_created
AFTER INSERT ON auth.users
FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

CREATE TABLE public.employment_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  temp_id integer NOT NULL,
  at timestamptz NOT NULL DEFAULT now(),
  type text NOT NULL,
  payload jsonb NOT NULL
);
GRANT SELECT, INSERT ON public.employment_events TO authenticated;
GRANT ALL ON public.employment_events TO service_role;
ALTER TABLE public.employment_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "employment_events_select_own" ON public.employment_events FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "employment_events_insert_own" ON public.employment_events FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE INDEX employment_events_user_at_idx ON public.employment_events (user_id, at);

CREATE TABLE public.strategies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  source text NOT NULL DEFAULT 'csv',
  raw_csv text,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  armed boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON public.strategies TO authenticated;
GRANT ALL ON public.strategies TO service_role;
ALTER TABLE public.strategies ENABLE ROW LEVEL SECURITY;
CREATE POLICY "strategies_all_own" ON public.strategies FOR ALL TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.market_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  market_id text NOT NULL,
  condition_id text,
  token_id text,
  question text NOT NULL,
  venue_yes_cents numeric,
  spot numeric,
  sigma numeric,
  model_yes_cents numeric,
  source text NOT NULL DEFAULT 'polymarket+coinbase'
);
GRANT SELECT, INSERT ON public.market_snapshots TO authenticated;
GRANT ALL ON public.market_snapshots TO service_role;
ALTER TABLE public.market_snapshots ENABLE ROW LEVEL SECURITY;
CREATE POLICY "market_snapshots_select_own" ON public.market_snapshots FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "market_snapshots_insert_own" ON public.market_snapshots FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE INDEX market_snapshots_user_at_idx ON public.market_snapshots (user_id, at);

CREATE TABLE public.proposals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  temp_id integer NOT NULL,
  strategy_id uuid REFERENCES public.strategies(id) ON DELETE SET NULL,
  market_id text,
  condition_id text,
  token_id text,
  question text NOT NULL,
  outcome text NOT NULL,
  limit_cents integer NOT NULL,
  shares integer NOT NULL,
  max_loss_cents integer NOT NULL,
  model_cents numeric,
  venue_cents numeric,
  edge_points numeric,
  rationale text,
  state text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  order_id text,
  error text
);
GRANT SELECT, INSERT, UPDATE ON public.proposals TO authenticated;
GRANT ALL ON public.proposals TO service_role;
ALTER TABLE public.proposals ENABLE ROW LEVEL SECURITY;
CREATE POLICY "proposals_select_own" ON public.proposals FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "proposals_insert_own" ON public.proposals FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
CREATE POLICY "proposals_update_own" ON public.proposals FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);
CREATE INDEX proposals_user_created_idx ON public.proposals (user_id, created_at);