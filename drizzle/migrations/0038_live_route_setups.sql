ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS trading_country text;

CREATE TABLE public.live_trade_setups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  token_id integer,
  live_mode text NOT NULL CHECK (live_mode IN ('kraken','robinhood','wallet')),
  chain text,
  trading_type text,
  route text NOT NULL,
  leverage numeric NOT NULL,
  country text,
  allowed boolean NOT NULL,
  blocked_reasons text[] NOT NULL DEFAULT '{}',
  placed boolean NOT NULL DEFAULT false,
  live_xp integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.live_trade_setups TO authenticated;
GRANT ALL ON public.live_trade_setups TO service_role;
ALTER TABLE public.live_trade_setups ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Holders read own live setups" ON public.live_trade_setups FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.live_leaderboard()
RETURNS TABLE(token_id integer, live_xp bigint, placed_trades bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT token_id, sum(live_xp)::bigint, count(*)::bigint
  FROM public.live_trade_setups
  WHERE placed AND token_id IS NOT NULL
  GROUP BY token_id ORDER BY 2 DESC LIMIT 25
$$;
REVOKE ALL ON FUNCTION public.live_leaderboard() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.live_leaderboard() TO authenticated;