CREATE UNIQUE INDEX IF NOT EXISTS strategies_one_armed_per_user ON public.strategies (user_id) WHERE armed;

CREATE OR REPLACE FUNCTION public.arm_strategy(_user_id uuid, _strategy_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.strategies WHERE id = _strategy_id AND user_id = _user_id) THEN
    RETURN false;
  END IF;
  UPDATE public.strategies SET armed = false WHERE user_id = _user_id AND armed AND id <> _strategy_id;
  UPDATE public.strategies SET armed = true, mode = 'live' WHERE id = _strategy_id AND user_id = _user_id;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.arm_strategy(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.arm_strategy(uuid, uuid) TO service_role;