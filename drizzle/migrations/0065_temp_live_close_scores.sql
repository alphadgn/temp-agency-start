-- Per-TEMP live XP from qualifying live closes. Service role writes the scores.
-- live_leaderboard sums the live_xp column. No order, exit, or credential table is changed.

CREATE TABLE IF NOT EXISTS public.temp_live_close_scores (
  position_id uuid PRIMARY KEY,
  token_id integer NOT NULL CHECK (token_id BETWEEN 1 AND 2222),
  user_id uuid NOT NULL,
  net_usd numeric NOT NULL,
  closed_at timestamptz NOT NULL,
  forced boolean NOT NULL,
  live_xp integer NOT NULL CHECK (live_xp >= 0),
  recorded_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON public.temp_live_close_scores TO service_role;
REVOKE ALL ON public.temp_live_close_scores FROM PUBLIC, anon, authenticated;
ALTER TABLE public.temp_live_close_scores ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS temp_live_close_scores_server_only ON public.temp_live_close_scores;
CREATE POLICY temp_live_close_scores_server_only ON public.temp_live_close_scores
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE INDEX IF NOT EXISTS temp_live_close_scores_token_idx
  ON public.temp_live_close_scores (token_id);

CREATE OR REPLACE FUNCTION public.live_leaderboard()
RETURNS TABLE(token_id integer, live_xp bigint, placed_trades bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT token_id, sum(live_xp)::bigint, count(*)::bigint
  FROM public.temp_live_close_scores
  GROUP BY token_id
  ORDER BY 2 DESC, 1 ASC
  LIMIT 25
$$;

REVOKE ALL ON FUNCTION public.live_leaderboard() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.live_leaderboard() TO authenticated;
