CREATE TABLE public.nft_agent_bindings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id integer NOT NULL CHECK (token_id BETWEEN 1 AND 2222),
  agent_id bigint NOT NULL UNIQUE CHECK (agent_id >= 0),
  agent_uri text NOT NULL,
  owner_address text NOT NULL CHECK (owner_address = lower(owner_address)),
  user_id uuid NOT NULL,
  tx_hash text NOT NULL UNIQUE CHECK (tx_hash = lower(tx_hash)),
  registered_at timestamptz NOT NULL DEFAULT now(),
  superseded_at timestamptz,
  superseded_reason text
);
CREATE UNIQUE INDEX nft_agent_bindings_one_current ON public.nft_agent_bindings (token_id) WHERE superseded_at IS NULL;
CREATE INDEX nft_agent_bindings_user_idx ON public.nft_agent_bindings (user_id, registered_at DESC);
GRANT SELECT ON public.nft_agent_bindings TO authenticated;
GRANT ALL ON public.nft_agent_bindings TO service_role;
ALTER TABLE public.nft_agent_bindings ENABLE ROW LEVEL SECURITY;
CREATE POLICY nft_agent_bindings_owner_read ON public.nft_agent_bindings FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);

CREATE TABLE public.agent_holder_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  binding_id uuid NOT NULL UNIQUE REFERENCES public.nft_agent_bindings(id),
  token_id integer NOT NULL CHECK (token_id BETWEEN 1 AND 2222),
  user_id uuid NOT NULL,
  holder_address text NOT NULL CHECK (holder_address = lower(holder_address)),
  agent_name text NOT NULL,
  agent_role text NOT NULL,
  personality text NOT NULL DEFAULT '',
  model_id text NOT NULL,
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'configured' CHECK (status IN ('configured', 'active', 'suspended')),
  suspended_reason text,
  activated_at timestamptz,
  suspended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_holder_sessions_user_idx ON public.agent_holder_sessions (user_id, token_id);
GRANT SELECT ON public.agent_holder_sessions TO authenticated;
GRANT ALL ON public.agent_holder_sessions TO service_role;
ALTER TABLE public.agent_holder_sessions ENABLE ROW LEVEL SECURITY;
CREATE POLICY agent_holder_sessions_owner_read ON public.agent_holder_sessions FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);

CREATE TABLE public.agent_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_id integer NOT NULL,
  user_id uuid NOT NULL,
  event text NOT NULL CHECK (event IN ('registered', 'configured', 'activated', 'suspended', 'recovered', 'ownership_changed')),
  actor_address text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_audit_log_user_idx ON public.agent_audit_log (user_id, token_id, created_at DESC);
GRANT SELECT ON public.agent_audit_log TO authenticated;
GRANT ALL ON public.agent_audit_log TO service_role;
ALTER TABLE public.agent_audit_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY agent_audit_log_owner_read ON public.agent_audit_log FOR SELECT TO authenticated USING ((select auth.uid()) = user_id);

CREATE OR REPLACE FUNCTION public.agent_audit_append_only() RETURNS trigger
LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  RAISE EXCEPTION 'agent_audit_log is append-only';
END $$;
CREATE TRIGGER agent_audit_log_append_only BEFORE UPDATE OR DELETE ON public.agent_audit_log
FOR EACH ROW EXECUTE FUNCTION public.agent_audit_append_only();

CREATE OR REPLACE FUNCTION public.bind_agent(
  p_user uuid, p_token integer, p_agent bigint, p_uri text, p_address text, p_tx text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old public.nft_agent_bindings%ROWTYPE;
  v_id uuid;
BEGIN
  SELECT * INTO v_old FROM public.nft_agent_bindings
   WHERE token_id = p_token AND superseded_at IS NULL FOR UPDATE;
  IF FOUND THEN
    IF v_old.owner_address = lower(p_address) OR v_old.user_id = p_user THEN
      RAISE EXCEPTION 'already_registered';
    END IF;
    UPDATE public.nft_agent_bindings
       SET superseded_at = now(), superseded_reason = 'ownership_changed'
     WHERE id = v_old.id;
    UPDATE public.agent_holder_sessions
       SET status = 'suspended', suspended_reason = 'ownership_changed', suspended_at = now(), updated_at = now()
     WHERE binding_id = v_old.id AND status <> 'suspended';
    INSERT INTO public.agent_audit_log (token_id, user_id, event, actor_address, detail)
    VALUES (p_token, v_old.user_id, 'ownership_changed', NULL, jsonb_build_object('agent_id', v_old.agent_id));
  END IF;
  INSERT INTO public.nft_agent_bindings (token_id, agent_id, agent_uri, owner_address, user_id, tx_hash)
  VALUES (p_token, p_agent, p_uri, lower(p_address), p_user, lower(p_tx))
  RETURNING id INTO v_id;
  INSERT INTO public.agent_audit_log (token_id, user_id, event, actor_address, detail)
  VALUES (p_token, p_user, 'registered', lower(p_address), jsonb_build_object('agent_id', p_agent, 'tx_hash', lower(p_tx)));
  RETURN v_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.bind_agent(uuid, integer, bigint, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bind_agent(uuid, integer, bigint, text, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.agent_audit_append_only() FROM PUBLIC, anon, authenticated;