-- Per-TEMP live XP. One row per closed live position, attributed by the
-- TEMP that placed it. live_leaderboard sums live_xp. No order path.

CREATE TABLE IF NOT EXISTS public.temp_live_close_xp (
  position_id uuid PRIMARY KEY,
  token_id integer NOT NULL CHECK (token_id BETWEEN 1 AND 2222),
  net_usd numeric NOT NULL,
  ny_day date NOT NULL,
  live_xp integer NOT NULL CHECK (live_xp >= 0),
  closed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.temp_live_close_xp TO service_role;
REVOKE ALL ON public.temp_live_close_xp FROM PUBLIC, anon, authenticated;
ALTER TABLE public.temp_live_close_xp ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS temp_live_close_xp_server_only ON public.temp_live_close_xp;
CREATE POLICY temp_live_close_xp_server_only ON public.temp_live_close_xp
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE INDEX IF NOT EXISTS temp_live_close_xp_token_idx ON public.temp_live_close_xp (token_id);

CREATE OR REPLACE FUNCTION public.live_leaderboard()
RETURNS TABLE(token_id integer, live_xp bigint, placed_trades bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT token_id, sum(live_xp)::bigint, count(*)::bigint
  FROM public.temp_live_close_xp
  GROUP BY token_id
  ORDER BY 2 DESC, 1 ASC
  LIMIT 25
$$;
REVOKE ALL ON FUNCTION public.live_leaderboard() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.live_leaderboard() TO authenticated;
