CREATE TABLE public.robinhood_mcp_equity_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  symbol text NOT NULL,
  side text NOT NULL CHECK (side = 'buy'),
  order_type text NOT NULL CHECK (order_type = 'limit'),
  time_in_force text NOT NULL DEFAULT 'gfd' CHECK (time_in_force IN ('gfd', 'gtc')),
  quantity numeric NOT NULL CHECK (quantity > 0),
  limit_price numeric NOT NULL CHECK (limit_price > 0),
  status text NOT NULL CHECK (status IN ('blocked', 'pending_approval', 'submitted', 'cancelled', 'failed')),
  venue_order_id text,
  review_tool text,
  place_tool text,
  detail text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX robinhood_mcp_equity_orders_user_created_idx ON public.robinhood_mcp_equity_orders (user_id, created_at DESC);
GRANT SELECT ON public.robinhood_mcp_equity_orders TO authenticated;
GRANT ALL ON public.robinhood_mcp_equity_orders TO service_role;
REVOKE ALL ON public.robinhood_mcp_equity_orders FROM anon;
ALTER TABLE public.robinhood_mcp_equity_orders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Holders read own agentic equity orders"
  ON public.robinhood_mcp_equity_orders
  FOR SELECT
  TO authenticated
  USING (auth.uid() = user_id);