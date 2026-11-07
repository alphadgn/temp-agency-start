CREATE TABLE public.review_suggestion_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL,
 review_id uuid NOT NULL REFERENCES public.risk_reviews(id),
 suggestion_index integer NOT NULL CHECK (suggestion_index >= 0),
 action text NOT NULL CHECK (action IN ('paper','reject')),
 candidate_id uuid REFERENCES public.paper_tournament_candidates(id),
 source_candidate_id uuid REFERENCES public.paper_tournament_candidates(id),
 suggestion jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE (user_id, review_id, suggestion_index),
 CHECK ((action = 'paper' AND candidate_id IS NOT NULL AND source_candidate_id IS NOT NULL) OR (action = 'reject' AND candidate_id IS NULL))
);
GRANT SELECT ON public.review_suggestion_decisions TO authenticated;
GRANT ALL ON public.review_suggestion_decisions TO service_role;
ALTER TABLE public.review_suggestion_decisions ENABLE ROW LEVEL SECURITY;
CREATE POLICY review_suggestion_decisions_owner_read ON public.review_suggestion_decisions FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE FUNCTION public.decide_review_suggestion(_user_id uuid, _review_id uuid, _suggestion_index integer, _action text, _source_candidate_id uuid DEFAULT NULL, _config jsonb DEFAULT NULL, _suggestion jsonb DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE decision_id uuid; candidate_id uuid; source_row public.paper_tournament_candidates%ROWTYPE; account_row public.paper_accounts%ROWTYPE;
BEGIN
 IF _action NOT IN ('paper','reject') OR _suggestion_index < 0 THEN RAISE EXCEPTION 'Invalid decision'; END IF;
 PERFORM 1 FROM public.risk_reviews WHERE id = _review_id AND user_id = _user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Review not found'; END IF;
 SELECT id INTO decision_id FROM public.review_suggestion_decisions WHERE user_id = _user_id AND review_id = _review_id AND suggestion_index = _suggestion_index;
 IF decision_id IS NOT NULL THEN RETURN decision_id; END IF;
 IF _action = 'paper' THEN
  SELECT * INTO account_row FROM public.paper_accounts WHERE user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Start a paper research account first'; END IF;
  IF account_row.tick_lease_until > now() THEN RAISE EXCEPTION 'Paper research is updating. Retry shortly'; END IF;
  IF account_row.reserve_usd < 250 THEN RAISE EXCEPTION 'Paper reserve needs at least $250'; END IF;
  SELECT * INTO source_row FROM public.paper_tournament_candidates WHERE id = _source_candidate_id AND user_id = _user_id AND venue = 'kraken' AND category = 'crypto' AND status = 'running' AND strategy IN ('reentry','pullback','hedge') FOR UPDATE;
  IF NOT FOUND OR _config->>'type' IS DISTINCT FROM 'spot' THEN RAISE EXCEPTION 'Eligible paper research agent not found'; END IF;
  INSERT INTO public.paper_tournament_candidates(user_id,slot,name,strategy,venue,category,origin,config,config_key,source_ref,initial_budget_usd,budget_usd,stake_usd)
  VALUES (_user_id,'review:'||_review_id||':'||_suggestion_index, source_row.name||' review '||left(_review_id::text,8)||'.'||_suggestion_index,source_row.strategy,'kraken','crypto','challenger',_config,'review:'||_review_id||':'||_suggestion_index,_source_candidate_id::text,250,250,10)
  RETURNING id INTO candidate_id;
  UPDATE public.paper_accounts SET reserve_usd = reserve_usd - 250 WHERE user_id = _user_id;
  INSERT INTO public.paper_tournament_log(user_id,kind,detail,candidate_id,data) VALUES (_user_id,'challenger','Holder started a review suggestion on PAPER: $250 from the paper reserve, $10 per trade. Live settings unchanged.',candidate_id,jsonb_build_object('reviewId',_review_id,'suggestionIndex',_suggestion_index));
 END IF;
 INSERT INTO public.review_suggestion_decisions(user_id,review_id,suggestion_index,action,candidate_id,source_candidate_id,suggestion)
 VALUES (_user_id,_review_id,_suggestion_index,_action,candidate_id,CASE WHEN _action = 'paper' THEN _source_candidate_id ELSE NULL END,COALESCE(_suggestion,'{}'::jsonb)) RETURNING id INTO decision_id;
 RETURN decision_id;
END; $$;
REVOKE ALL ON FUNCTION public.decide_review_suggestion(uuid,uuid,integer,text,uuid,jsonb,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.decide_review_suggestion(uuid,uuid,integer,text,uuid,jsonb,jsonb) TO service_role;
CREATE FUNCTION public.keep_review_decision() RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$ BEGIN RAISE EXCEPTION 'Review decisions are append-only'; END; $$;
CREATE TRIGGER review_decisions_append_only BEFORE UPDATE OR DELETE ON public.review_suggestion_decisions FOR EACH ROW EXECUTE FUNCTION public.keep_review_decision();