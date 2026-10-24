DROP FUNCTION IF EXISTS public.candle_series(text, integer, timestamptz);
CREATE FUNCTION public.candle_series(p_pair text, p_interval integer, p_from timestamptz DEFAULT '-infinity')
RETURNS json
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT coalesce(json_agg(json_build_array(
           (extract(epoch FROM open_time) * 1000)::bigint, open::float8, high::float8, low::float8, close::float8, volume::float8) ORDER BY open_time), '[]'::json)
  FROM public.candles
  WHERE pair = p_pair AND interval_minutes = p_interval AND open_time >= p_from;
$$;
REVOKE ALL ON FUNCTION public.candle_series(text, integer, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.candle_series(text, integer, timestamptz) TO anon, authenticated, service_role;