-- Kill switch, database layer: an order row can never become "placed" from a
-- pre-send state while the holder's switch is paused or stopped. Reconciling an
-- order that was already accepted (resting -> placed) is not blocked.
CREATE OR REPLACE FUNCTION public.proposals_placed_requires_running()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  _state text;
BEGIN
  IF NEW.state = 'placed'
     AND (TG_OP = 'INSERT' OR OLD.state IN ('pending', 'approved', 'placing')) THEN
    SELECT trading_state INTO _state FROM public.profiles WHERE id = NEW.user_id;
    IF _state IS DISTINCT FROM 'running' THEN
      RAISE EXCEPTION 'trading_halted: trading is % for this holder, the order cannot be recorded as placed', COALESCE(_state, 'unreadable')
        USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.proposals_placed_requires_running() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS proposals_placed_requires_running ON public.proposals;
CREATE TRIGGER proposals_placed_requires_running
BEFORE INSERT OR UPDATE OF state ON public.proposals
FOR EACH ROW EXECUTE FUNCTION public.proposals_placed_requires_running();