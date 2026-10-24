-- One round trip for a long candle series: [[epoch_ms, o, h, l, c, v], ...], oldest first. Candles are public price data.
CREATE OR REPLACE FUNCTION public.candle_series(p_pair text, p_interval integer, p_from timestamptz DEFAULT '-infinity')
RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_array(
           (extract(epoch FROM open_time) * 1000)::bigint, open, high, low, close, volume) ORDER BY open_time), '[]'::jsonb)
  FROM public.candles
  WHERE pair = p_pair AND interval_minutes = p_interval AND open_time >= p_from;
$$;
REVOKE ALL ON FUNCTION public.candle_series(text, integer, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.candle_series(text, integer, timestamptz) TO anon, authenticated, service_role;

ALTER TABLE public.backtests DROP CONSTRAINT backtests_kind_check;
ALTER TABLE public.backtests ADD CONSTRAINT backtests_kind_check CHECK (kind = ANY (ARRAY[
  'short','kalshi_perps','hedge_point_flow','hedge_point_full',
  'hedge_point_flow_chunk','hedge_point_full_chunk','reentry','pullback','probability','event_edge','strategy_compare']));