-- Public secondary-market data for the TEMP collection (OpenSea): sales, snapshots and floor points.
-- Server-only: read inside a server function with the service role, never from the browser.

CREATE TABLE public.collection_market_sales (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  chain text NOT NULL,
  tx_hash text NOT NULL,
  token_id text NOT NULL DEFAULT '',
  order_hash text NOT NULL DEFAULT '',
  sold_at timestamptz NOT NULL,
  quantity integer NOT NULL DEFAULT 1,
  price_amount numeric NOT NULL,
  price_symbol text NOT NULL,
  usd_value numeric,
  source text NOT NULL DEFAULT 'opensea',
  recorded_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT collection_market_sales_unique UNIQUE (slug, tx_hash, token_id, order_hash)
);
CREATE INDEX collection_market_sales_slug_time ON public.collection_market_sales (slug, sold_at);

CREATE TABLE public.collection_market_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  taken_at timestamptz NOT NULL DEFAULT now(),
  floor_price numeric,
  floor_symbol text,
  floor_usd numeric,
  num_owners integer,
  total_sales integer,
  total_volume numeric,
  volume_symbol text,
  intervals jsonb NOT NULL DEFAULT '[]'::jsonb,
  listed_count integer,
  opensea_url text
);
CREATE INDEX collection_market_snapshots_slug_time ON public.collection_market_snapshots (slug, taken_at DESC);

CREATE TABLE public.collection_floor_points (
  slug text NOT NULL,
  at timestamptz NOT NULL,
  price numeric NOT NULL,
  symbol text,
  usd numeric,
  source text NOT NULL DEFAULT 'opensea_floor_history',
  PRIMARY KEY (slug, at)
);

GRANT ALL ON public.collection_market_sales TO service_role;
GRANT ALL ON public.collection_market_snapshots TO service_role;
GRANT ALL ON public.collection_floor_points TO service_role;
REVOKE ALL ON public.collection_market_sales FROM anon, authenticated;
REVOKE ALL ON public.collection_market_snapshots FROM anon, authenticated;
REVOKE ALL ON public.collection_floor_points FROM anon, authenticated;

ALTER TABLE public.collection_market_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_market_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_floor_points ENABLE ROW LEVEL SECURITY;

CREATE POLICY collection_market_sales_server_only ON public.collection_market_sales AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY collection_market_snapshots_server_only ON public.collection_market_snapshots AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY collection_floor_points_server_only ON public.collection_floor_points AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);