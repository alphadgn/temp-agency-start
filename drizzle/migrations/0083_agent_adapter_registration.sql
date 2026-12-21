ALTER TABLE public.nft_agent_bindings
  ADD COLUMN registered_via text NOT NULL DEFAULT 'identity'
  CHECK (registered_via IN ('identity', 'adapter'));

ALTER TABLE public.agent_audit_log DROP CONSTRAINT IF EXISTS agent_audit_log_event_check;
ALTER TABLE public.agent_audit_log ADD CONSTRAINT agent_audit_log_event_check
  CHECK (event IN ('registered', 'configured', 'activated', 'suspended', 'recovered', 'ownership_changed', 'commissioned', 'decommissioned', 'listed'));

CREATE FUNCTION public.bind_agent_via(
  p_user uuid, p_token integer, p_agent bigint, p_uri text, p_address text, p_tx text, p_via text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_old public.nft_agent_bindings%ROWTYPE;
  v_id uuid;
BEGIN
  IF p_via NOT IN ('identity', 'adapter') THEN
    RAISE EXCEPTION 'bad_via';
  END IF;
  SELECT * INTO v_old FROM public.nft_agent_bindings
   WHERE token_id = p_token AND superseded_at IS NULL FOR UPDATE;
  IF FOUND THEN
    IF v_old.user_id = p_user AND v_old.registered_via = 'identity' AND p_via = 'adapter' THEN
      UPDATE public.nft_agent_bindings
         SET agent_id = p_agent, agent_uri = p_uri, owner_address = lower(p_address),
             tx_hash = lower(p_tx), registered_via = 'adapter'
       WHERE id = v_old.id;
      INSERT INTO public.agent_audit_log (token_id, user_id, event, actor_address, detail)
      VALUES (p_token, p_user, 'listed', lower(p_address), jsonb_build_object(
        'agent_id', p_agent, 'tx_hash', lower(p_tx),
        'previous_agent_id', v_old.agent_id, 'previous_tx_hash', v_old.tx_hash));
      RETURN v_old.id;
    END IF;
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
  INSERT INTO public.nft_agent_bindings (token_id, agent_id, agent_uri, owner_address, user_id, tx_hash, registered_via)
  VALUES (p_token, p_agent, p_uri, lower(p_address), p_user, lower(p_tx), p_via)
  RETURNING id INTO v_id;
  INSERT INTO public.agent_audit_log (token_id, user_id, event, actor_address, detail)
  VALUES (p_token, p_user, 'registered', lower(p_address), jsonb_build_object('agent_id', p_agent, 'tx_hash', lower(p_tx), 'via', p_via));
  RETURN v_id;
END $$;
REVOKE EXECUTE ON FUNCTION public.bind_agent_via(uuid, integer, bigint, text, text, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bind_agent_via(uuid, integer, bigint, text, text, text, text) TO service_role;