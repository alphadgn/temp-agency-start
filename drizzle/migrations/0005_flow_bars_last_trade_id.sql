ALTER TABLE public.flow_bars ADD COLUMN last_trade_id bigint NOT NULL DEFAULT 0;
ALTER TABLE public.flow_cursors ADD COLUMN lease_until timestamptz;