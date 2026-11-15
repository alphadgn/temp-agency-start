CREATE TABLE public.robinhood_mcp_pending (
 state_hash text PRIMARY KEY,
 user_id uuid NOT NULL,
 verifier_enc text NOT NULL,
 browser_hash text NOT NULL,
 client_id text NOT NULL,
 redirect_uri text NOT NULL,
 metadata jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.robinhood_mcp_pending TO service_role;
REVOKE ALL ON public.robinhood_mcp_pending FROM anon, authenticated;
ALTER TABLE public.robinhood_mcp_pending ENABLE ROW LEVEL SECURITY;
CREATE POLICY robinhood_mcp_pending_server_only ON public.robinhood_mcp_pending AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE TABLE public.robinhood_mcp_connections (
 user_id uuid PRIMARY KEY,
 tokens_enc text NOT NULL,
 client_id text NOT NULL,
 metadata jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 account_label text,
 tools jsonb NOT NULL DEFAULT '[]',
 capabilities jsonb NOT NULL DEFAULT '{}',
 verified_at timestamptz,
 refresh_lease_until timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT ALL ON public.robinhood_mcp_connections TO service_role;
REVOKE ALL ON public.robinhood_mcp_connections FROM anon, authenticated;
ALTER TABLE public.robinhood_mcp_connections ENABLE ROW LEVEL SECURITY;
CREATE POLICY robinhood_mcp_connections_server_only ON public.robinhood_mcp_connections AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE FUNCTION public.consume_robinhood_mcp_state(p_hash text, p_browser_hash text) RETURNS SETOF public.robinhood_mcp_pending LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
 DELETE FROM public.robinhood_mcp_pending WHERE state_hash = p_hash AND browser_hash = p_browser_hash AND expires_at > now() RETURNING *;
$$;
REVOKE ALL ON FUNCTION public.consume_robinhood_mcp_state(text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_robinhood_mcp_state(text,text) TO service_role;
CREATE FUNCTION public.claim_robinhood_mcp_refresh(p_user_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
 BEGIN
 UPDATE public.robinhood_mcp_connections SET refresh_lease_until = now() + interval '30 seconds' WHERE user_id = p_user_id AND (refresh_lease_until IS NULL OR refresh_lease_until < now());
 RETURN FOUND;
 END;
$$;
REVOKE ALL ON FUNCTION public.claim_robinhood_mcp_refresh(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_robinhood_mcp_refresh(uuid) TO service_role;