CREATE FUNCTION public.capture_proposal_trade_idea() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
DECLARE payload jsonb; h text; instrument_name text; v integer;
BEGIN
  instrument_name := COALESCE(NEW.pair, NEW.symbol, NEW.token_id, NEW.condition_id, NEW.id::text);
  SELECT max(version) INTO v FROM public.strategy_versions WHERE strategy_id=NEW.strategy_id AND user_id=NEW.user_id;
  payload := jsonb_build_object('venue', NEW.venue, 'instrument', instrument_name, 'entry', NEW.limit_cents,
    'size', NEW.size, 'strategy', NEW.strategy_id, 'version', v, 'mode', NEW.mode);
  h := md5(payload::text);
  INSERT INTO public.trade_ideas(user_id,source_type,source_ref,mode,venue,instrument,direction,strategy_id,strategy_version,
    order_type,entry_low,entry_high,sizing,evidence,validation,invalidation,expires_at,state,state_reason,content_hash,window_key,dedupe_key)
  VALUES(NEW.user_id,'desk_rule',NEW.id::text,NEW.mode,COALESCE(NEW.venue,'polymarket'),instrument_name,'long',NEW.strategy_id,v,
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
CREATE TRIGGER proposals_capture_trade_idea BEFORE INSERT ON public.proposals
  FOR EACH ROW EXECUTE FUNCTION public.capture_proposal_trade_idea();

CREATE OR REPLACE FUNCTION public.v14_credit_paper_close() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE credited integer; credit numeric; original_week date;
BEGIN
  IF OLD.closed_at IS NULL AND NEW.closed_at IS NOT NULL AND NEW.pool='paper' AND NEW.exit_price IS NOT NULL THEN
    IF NEW.exit_price <= 0 OR NEW.exit_fee IS NULL OR NEW.exit_fee < 0 THEN
      RAISE EXCEPTION 'Invalid paper close proceeds';
    END IF;
    credit := NEW.quantity*NEW.exit_price-NEW.exit_fee;
    IF NEW.research THEN
      original_week := date_trunc('week',NEW.opened_at AT TIME ZONE 'America/New_York')::date;
      UPDATE public.account_balances SET cash_usd=cash_usd+credit WHERE research AND week_start=original_week;
    ELSE
      UPDATE public.account_balances SET cash_usd=cash_usd+credit
        WHERE user_id=NEW.user_id AND epoch=NEW.epoch AND NOT research;
    END IF;
    GET DIAGNOSTICS credited = ROW_COUNT;
    IF credited <> 1 THEN RAISE EXCEPTION 'The original paper balance is missing or ambiguous'; END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.v14_credit_paper_close() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.v14_credit_paper_close() TO service_role;