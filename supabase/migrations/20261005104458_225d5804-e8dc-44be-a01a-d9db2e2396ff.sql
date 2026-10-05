-- 1. Proposals: server-only writes, token hashes unreadable.
REVOKE INSERT, UPDATE, DELETE ON public.proposals FROM anon, authenticated;
DROP POLICY IF EXISTS proposals_insert_own ON public.proposals;
DROP POLICY IF EXISTS proposals_update_own ON public.proposals;
REVOKE SELECT ON public.proposals FROM anon, authenticated;
GRANT SELECT (id,user_id,temp_id,strategy_id,market_id,condition_id,token_id,question,outcome,limit_cents,max_loss_cents,model_cents,venue_cents,edge_points,rationale,state,created_at,decided_at,order_id,error,token_expires_at,decided_via,rule_index,avg_fill_cents,venue_status,last_reconciled_at,symbol,bucket,expiry_at,mode,venue,pair,userref,venue_order_id,size,filled_size,fee_cents) ON public.proposals TO authenticated;

-- 2. Employment record and snapshots: server-only writes.
REVOKE INSERT, UPDATE, DELETE ON public.employment_events FROM anon, authenticated;
DROP POLICY IF EXISTS employment_events_insert_own ON public.employment_events;
REVOKE INSERT, UPDATE, DELETE ON public.market_snapshots FROM anon, authenticated;
DROP POLICY IF EXISTS market_snapshots_insert_own ON public.market_snapshots;

-- 3. Assignments, schedule, strategies: read own, server writes.
REVOKE INSERT, UPDATE, DELETE ON public.assignments, public.automation_settings, public.strategies FROM anon, authenticated;
DROP POLICY IF EXISTS assignments_all_own ON public.assignments;
DROP POLICY IF EXISTS automation_settings_all_own ON public.automation_settings;
DROP POLICY IF EXISTS strategies_all_own ON public.strategies;
CREATE POLICY assignments_select_own ON public.assignments FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY automation_settings_select_own ON public.automation_settings FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY strategies_select_own ON public.strategies FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- 4. Profiles: server writes only (incl. the column grant on automatic_notices).
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon, authenticated;
REVOKE UPDATE (automatic_notices) ON public.profiles FROM authenticated;
DROP POLICY IF EXISTS profiles_update_own ON public.profiles;

-- 5. Other tables: nothing for the browser to write.
REVOKE ALL ON public.siwe_used_nonces FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.agency_plans, public.risk_reviews, public.wallet_links, public.user_roles FROM anon, authenticated;
REVOKE ALL ON public.help_desk_limits, public.kraken_book_cache, public.kraken_credentials, public.robinhood_credentials, public.trading_credentials, public.service_config, public.venue_nonces FROM anon, authenticated;

-- 6. Roles.
ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS granted_by uuid;
ALTER TABLE public.user_roles ADD COLUMN IF NOT EXISTS granted_at timestamptz NOT NULL DEFAULT now();

CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role)
$$;
REVOKE EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;

-- The founder's super_admin row can never be deleted or changed.
CREATE OR REPLACE FUNCTION public.protect_founder_role()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF OLD.role::text = 'super_admin' AND OLD.user_id = '1779e591-4acf-4c22-afe2-e2deefb75d94'::uuid THEN
    RAISE EXCEPTION 'The founder''s super_admin role cannot be revoked';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
DROP TRIGGER IF EXISTS user_roles_protect_founder ON public.user_roles;
CREATE TRIGGER user_roles_protect_founder BEFORE UPDATE OR DELETE ON public.user_roles
FOR EACH ROW EXECUTE FUNCTION public.protect_founder_role();

INSERT INTO public.user_roles (user_id, role, granted_at)
VALUES ('1779e591-4acf-4c22-afe2-e2deefb75d94', 'super_admin', now())
ON CONFLICT (user_id, role) DO NOTHING;

-- 7. Append-only admin audit.
CREATE TABLE public.admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor uuid NOT NULL,
  action text NOT NULL,
  target text,
  reason text,
  at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.admin_audit TO authenticated;
GRANT ALL ON public.admin_audit TO service_role;
ALTER TABLE public.admin_audit ENABLE ROW LEVEL SECURITY;
CREATE POLICY admin_audit_staff_read ON public.admin_audit FOR SELECT TO authenticated
USING (public.has_role(auth.uid(), 'admin') OR public.has_role(auth.uid(), 'super_admin'));
CREATE OR REPLACE FUNCTION public.admin_audit_append_only()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN RAISE EXCEPTION 'admin_audit is append-only'; END $$;
CREATE TRIGGER admin_audit_no_change BEFORE UPDATE OR DELETE ON public.admin_audit
FOR EACH ROW EXECUTE FUNCTION public.admin_audit_append_only();

-- 8. App-wide controls (the global kill switch). Everyone may read the flag for the banner.
CREATE TABLE public.app_controls (
  key text PRIMARY KEY,
  active boolean NOT NULL DEFAULT false,
  reason text NOT NULL DEFAULT '',
  set_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.app_controls TO anon, authenticated;
GRANT ALL ON public.app_controls TO service_role;
ALTER TABLE public.app_controls ENABLE ROW LEVEL SECURITY;
CREATE POLICY app_controls_public_read ON public.app_controls FOR SELECT TO anon, authenticated USING (true);
INSERT INTO public.app_controls (key, active) VALUES ('live_kill_switch', false) ON CONFLICT DO NOTHING;

-- 9. System health events (cron runs, upstream errors). Server-only.
CREATE TABLE public.system_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source text NOT NULL,
  ok boolean NOT NULL,
  detail text NOT NULL DEFAULT '',
  at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.system_events TO service_role;
ALTER TABLE public.system_events ENABLE ROW LEVEL SECURITY;
CREATE INDEX system_events_source_at ON public.system_events (source, at DESC);