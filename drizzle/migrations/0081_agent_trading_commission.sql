ALTER TABLE public.agent_holder_sessions
  ADD COLUMN trading_commissioned boolean NOT NULL DEFAULT false,
  ADD COLUMN commissioned_at timestamptz;

CREATE OR REPLACE FUNCTION public.agent_commission_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.status <> 'active' THEN
    NEW.trading_commissioned := false;
    NEW.commissioned_at := NULL;
  ELSIF NEW.trading_commissioned AND NEW.commissioned_at IS NULL THEN
    NEW.commissioned_at := now();
  ELSIF NOT NEW.trading_commissioned THEN
    NEW.commissioned_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.agent_commission_guard() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER agent_commission_guard
  BEFORE INSERT OR UPDATE ON public.agent_holder_sessions
  FOR EACH ROW EXECUTE FUNCTION public.agent_commission_guard();

ALTER TABLE public.agent_audit_log DROP CONSTRAINT IF EXISTS agent_audit_log_event_check;
ALTER TABLE public.agent_audit_log ADD CONSTRAINT agent_audit_log_event_check
  CHECK (event IN ('registered', 'configured', 'activated', 'suspended', 'recovered', 'ownership_changed', 'commissioned', 'decommissioned'));