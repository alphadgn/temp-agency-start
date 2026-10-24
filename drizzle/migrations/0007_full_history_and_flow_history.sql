ALTER TABLE public.candles DROP CONSTRAINT candles_source_check;
ALTER TABLE public.candles ADD CONSTRAINT candles_source_check CHECK (source = ANY (ARRAY['ohlc','trades','coinbase','kraken_ohlcvt']));

-- Notional from trades above the p95 trade size of their 1,000-trade page. NULL = not measured (bars stored before this column).
ALTER TABLE public.flow_bars ADD COLUMN IF NOT EXISTS large_notional numeric;

-- A third lane walks Kraken Trades from the pair's first trade up to the first stored bar.
ALTER TABLE public.flow_cursors DROP CONSTRAINT flow_cursors_lane_check;
ALTER TABLE public.flow_cursors ADD CONSTRAINT flow_cursors_lane_check CHECK (lane = ANY (ARRAY['live','backfill','history']));
ALTER TABLE public.flow_cursors ADD COLUMN IF NOT EXISTS inception_at timestamptz;