-- One "Go live" acceptance: every switch in one transaction, server-only.
CREATE OR REPLACE FUNCTION public.go_live(_user_id uuid, _strategy_id uuid, _venue text, _auto_exit boolean, _audit jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _now timestamptz := now();
  _ms bigint := (extract(epoch from now()) * 1000)::bigint;
  _temp integer;
BEGIN
  IF _venue NOT IN ('kraken', 'robinhood') THEN
    RAISE EXCEPTION 'go_live: venue must be kraken or robinhood';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.strategies WHERE id = _strategy_id AND user_id = _user_id) THEN
    RETURN false;
  END IF;
  SELECT temp_id INTO _temp FROM public.assignments WHERE user_id = _user_id AND active ORDER BY created_at LIMIT 1;
  IF _temp IS NULL THEN
    RETURN false;
  END IF;

  UPDATE public.profiles
     SET live_enabled = true, automatic = true, trading_state = 'running', trading_state_changed_at = _now
   WHERE id = _user_id;

  INSERT INTO public.agency_plans (user_id, plan)
  VALUES (_user_id, jsonb_build_object('mode', 'solo', 'roles', '{}'::jsonb, 'infoPolicy', 'auto', 'autoCountersign', false,
                                       'tradeAuthority', 'autonomous', 'authorityAgreedAt', _ms))
  ON CONFLICT (user_id) DO UPDATE
    SET plan = public.agency_plans.plan
      || jsonb_build_object(
           'tradeAuthority', 'autonomous',
           'authorityAgreedAt', COALESCE(NULLIF(public.agency_plans.plan->'authorityAgreedAt', 'null'::jsonb), to_jsonb(_ms))
         );

  IF _auto_exit THEN
    UPDATE public.strategies SET auto_exit_agreed_at = COALESCE(auto_exit_agreed_at, _now)
     WHERE id = _strategy_id AND user_id = _user_id;
  END IF;

  UPDATE public.strategies SET armed = false WHERE user_id = _user_id AND armed AND id <> _strategy_id;
  UPDATE public.strategies SET armed = true, mode = 'live' WHERE id = _strategy_id AND user_id = _user_id;

  INSERT INTO public.automation_settings (user_id, enabled, interval_minutes, mode, venue)
  VALUES (_user_id, true, 15, 'live', _venue)
  ON CONFLICT (user_id) DO UPDATE SET enabled = true, mode = 'live', venue = EXCLUDED.venue;

  UPDATE public.assignments SET venue = _venue, mode = 'live' WHERE user_id = _user_id AND active;

  INSERT INTO public.employment_events (user_id, temp_id, at, type, payload)
  VALUES (_user_id, _temp, _now, 'go_live',
          _audit || jsonb_build_object('id', 'go-live-' || _ms, 'at', _ms, 'tempId', _temp, 'type', 'go_live',
                                       'strategyId', _strategy_id, 'venue', _venue));
  RETURN true;
END;
$$;

-- Stop live: entries stop (every strategy disarmed, schedule off, live off).
-- Protective exits never read these switches, so open positions keep them.
CREATE OR REPLACE FUNCTION public.stop_live(_user_id uuid, _audit jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _now timestamptz := now();
  _ms bigint := (extract(epoch from now()) * 1000)::bigint;
  _temp integer;
BEGIN
  UPDATE public.strategies SET armed = false WHERE user_id = _user_id AND armed;
  UPDATE public.profiles SET live_enabled = false WHERE id = _user_id;
  UPDATE public.automation_settings SET enabled = false WHERE user_id = _user_id;
  SELECT temp_id INTO _temp FROM public.assignments WHERE user_id = _user_id AND active ORDER BY created_at LIMIT 1;
  IF _temp IS NOT NULL THEN
    INSERT INTO public.employment_events (user_id, temp_id, at, type, payload)
    VALUES (_user_id, _temp, _now, 'stop_live',
            _audit || jsonb_build_object('id', 'stop-live-' || _ms, 'at', _ms, 'tempId', _temp, 'type', 'stop_live'));
  END IF;
  RETURN true;
END;
$$;

-- Go paper: live off, this strategy armed, schedule on for the venue.
CREATE OR REPLACE FUNCTION public.go_paper(_user_id uuid, _strategy_id uuid, _venue text, _audit jsonb)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  _now timestamptz := now();
  _ms bigint := (extract(epoch from now()) * 1000)::bigint;
  _temp integer;
BEGIN
  IF _venue NOT IN ('kraken', 'robinhood') THEN
    RAISE EXCEPTION 'go_paper: venue must be kraken or robinhood';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.strategies WHERE id = _strategy_id AND user_id = _user_id) THEN
    RETURN false;
  END IF;
  UPDATE public.profiles SET live_enabled = false, trading_state = 'running', trading_state_changed_at = _now WHERE id = _user_id;
  UPDATE public.strategies SET armed = false WHERE user_id = _user_id AND armed AND id <> _strategy_id;
  UPDATE public.strategies SET armed = true, mode = 'live' WHERE id = _strategy_id AND user_id = _user_id;
  INSERT INTO public.automation_settings (user_id, enabled, interval_minutes, mode, venue)
  VALUES (_user_id, true, 15, 'live', _venue)
  ON CONFLICT (user_id) DO UPDATE SET enabled = true, mode = 'live', venue = EXCLUDED.venue;
  UPDATE public.assignments SET venue = _venue WHERE user_id = _user_id AND active;
  SELECT temp_id INTO _temp FROM public.assignments WHERE user_id = _user_id AND active ORDER BY created_at LIMIT 1;
  IF _temp IS NOT NULL THEN
    INSERT INTO public.employment_events (user_id, temp_id, at, type, payload)
    VALUES (_user_id, _temp, _now, 'go_paper',
            _audit || jsonb_build_object('id', 'go-paper-' || _ms, 'at', _ms, 'tempId', _temp, 'type', 'go_paper',
                                         'strategyId', _strategy_id, 'venue', _venue));
  END IF;
  RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.go_live(uuid, uuid, text, boolean, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.stop_live(uuid, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.go_paper(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.go_live(uuid, uuid, text, boolean, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.stop_live(uuid, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.go_paper(uuid, uuid, text, jsonb) TO service_role;