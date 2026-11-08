ALTER TABLE public.assignments ADD COLUMN paper_strategy_id uuid REFERENCES public.strategies(id), ADD COLUMN paper_strategy_snapshot jsonb, ADD COLUMN paper_strategy_selected_at timestamptz;
CREATE OR REPLACE FUNCTION public.choose_temp_paper_strategy(_user_id uuid,_assignment_id uuid,_strategy_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE post public.assignments%ROWTYPE; chosen public.strategies%ROWTYPE;
BEGIN
 IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM 1 FROM public.automation_settings WHERE user_id=_user_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM public.automation_settings WHERE user_id=_user_id AND run_lease_until>now()) THEN RAISE EXCEPTION 'A trade cycle is running. Wait for it to finish.'; END IF;
 SELECT * INTO post FROM public.assignments WHERE id=_assignment_id AND user_id=_user_id AND active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Active TEMP assignment not found'; END IF;
 IF EXISTS(SELECT 1 FROM public.positions WHERE user_id=_user_id AND temp_id=post.temp_id AND mode='paper' AND status='open') OR EXISTS(SELECT 1 FROM public.proposals WHERE user_id=_user_id AND temp_id=post.temp_id AND mode='paper' AND state IN ('pending','approved','placing','placed','resting')) THEN RAISE EXCEPTION 'This TEMP has an open paper cycle. Its strategy stays locked until the cycle ends.'; END IF;
 SELECT * INTO chosen FROM public.strategies WHERE id=_strategy_id AND user_id=_user_id FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose a strategy on your account'; END IF;
 UPDATE public.assignments SET paper_strategy_id=chosen.id,paper_strategy_snapshot=jsonb_build_object('id',chosen.id,'name',chosen.name,'kind',chosen.kind,'params',chosen.params),paper_strategy_selected_at=now() WHERE id=post.id;
 INSERT INTO public.employment_events(user_id,temp_id,at,type,payload) VALUES(_user_id,post.temp_id,now(),'paper_strategy_selected',jsonb_build_object('strategyId',chosen.id,'assignmentId',post.id,'mode','paper'));
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.choose_temp_paper_strategy(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.choose_temp_paper_strategy(uuid,uuid,uuid) TO service_role;