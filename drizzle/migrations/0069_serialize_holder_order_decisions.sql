CREATE TABLE public.order_decision_leases (user_id uuid PRIMARY KEY, token uuid NOT NULL, expires_at timestamptz NOT NULL);
GRANT ALL ON public.order_decision_leases TO service_role;
REVOKE ALL ON public.order_decision_leases FROM anon, authenticated;
ALTER TABLE public.order_decision_leases ENABLE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.claim_order_decision(p_user_id uuid, p_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
 INSERT INTO public.order_decision_leases(user_id,token,expires_at) VALUES(p_user_id,p_token,clock_timestamp()+interval '3 minutes')
 ON CONFLICT(user_id) DO UPDATE SET token=EXCLUDED.token,expires_at=EXCLUDED.expires_at WHERE order_decision_leases.expires_at < clock_timestamp();
 GET DIAGNOSTICS n = ROW_COUNT; RETURN n=1;
END $$;
CREATE OR REPLACE FUNCTION public.refresh_order_decision(p_user_id uuid, p_token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n integer;
BEGIN
 UPDATE public.order_decision_leases SET expires_at=clock_timestamp()+interval '3 minutes' WHERE user_id=p_user_id AND token=p_token AND expires_at>clock_timestamp();
 GET DIAGNOSTICS n = ROW_COUNT; RETURN n=1;
END $$;
CREATE OR REPLACE FUNCTION public.release_order_decision(p_user_id uuid, p_token uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$ DELETE FROM public.order_decision_leases WHERE user_id=p_user_id AND token=p_token; $$;
REVOKE ALL ON FUNCTION public.claim_order_decision(uuid,uuid), public.refresh_order_decision(uuid,uuid), public.release_order_decision(uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_order_decision(uuid,uuid), public.refresh_order_decision(uuid,uuid), public.release_order_decision(uuid,uuid) TO service_role;