CREATE FUNCTION public.claim_bell_scan_attempt(p_slot text, p_trigger text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE n integer; i uuid;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('bell-scan:'||p_slot, 0));
  UPDATE public.scan_run_attempts SET finished_at=now(),status='abandoned',errors=jsonb_build_array('The previous worker did not finish within two minutes.')
    WHERE slot_key=p_slot AND finished_at IS NULL AND started_at < now()-interval '2 minutes';
  IF EXISTS(SELECT 1 FROM public.scan_run_attempts WHERE slot_key=p_slot AND (finished_at IS NULL OR status='complete')) THEN RETURN NULL; END IF;
  SELECT COALESCE(max(attempt),0)+1 INTO n FROM public.scan_run_attempts WHERE slot_key=p_slot;
  IF n>12 THEN RETURN NULL; END IF;
  INSERT INTO public.scan_run_attempts(slot_key,attempt,trigger) VALUES(p_slot,n,p_trigger) RETURNING id INTO i;
  RETURN i;
END $$;
REVOKE ALL ON FUNCTION public.claim_bell_scan_attempt(text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_bell_scan_attempt(text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.capture_proposal_trade_idea() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE payload jsonb; h text; instrument_name text; v integer; side text;
BEGIN
  instrument_name := COALESCE(NEW.pair, NEW.symbol, NEW.token_id, NEW.condition_id, NEW.id::text);
  side := CASE WHEN NEW.mode='paper' AND NEW.bucket LIKE '%:short' THEN 'short' ELSE 'long' END;
  SELECT max(version) INTO v FROM public.strategy_versions WHERE strategy_id=NEW.strategy_id AND user_id=NEW.user_id;
  payload := jsonb_build_object('venue', NEW.venue, 'instrument', instrument_name, 'entry', NEW.limit_cents,
    'size', NEW.size, 'strategy', NEW.strategy_id, 'version', v, 'mode', NEW.mode,'direction',side);
  h := md5(payload::text);
  INSERT INTO public.trade_ideas(user_id,source_type,source_ref,mode,venue,instrument,direction,strategy_id,strategy_version,
    order_type,entry_low,entry_high,sizing,evidence,validation,invalidation,expires_at,state,state_reason,content_hash,window_key,dedupe_key)
  VALUES(NEW.user_id,'desk_rule',NEW.id::text,NEW.mode,COALESCE(NEW.venue,'polymarket'),instrument_name,side,NEW.strategy_id,v,
    COALESCE(NEW.entry_order,'limit'),NULLIF(NEW.limit_cents,0)/100.0,NULLIF(NEW.limit_cents,0)/100.0,
    jsonb_build_object('quantity',NEW.size,'maxLossCents',NEW.max_loss_cents),
    jsonb_build_array(jsonb_build_object('source','desk proposal','observedAt',NEW.created_at,'indicator','rationale','value',NEW.rationale)),
    '[]'::jsonb,NEW.rationale,NEW.token_expires_at,'incomplete','Proposal observation only; complete exit and validation evidence has not been attached.',
    h,NEW.id::text,'proposal:'||NEW.id::text)
  ON CONFLICT(dedupe_key) DO NOTHING;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.capture_proposal_trade_idea() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.capture_proposal_trade_idea() TO service_role;