-- Chief-pass offering. The file is listed for paper and live presentation.
-- It stays unarmed and places_orders stays false, so this table cannot send an order.

ALTER TABLE public.think_tank_strategy_files
  ADD COLUMN IF NOT EXISTS offered_books text NOT NULL DEFAULT 'paper_and_live' CHECK (offered_books = 'paper_and_live'),
  ADD COLUMN IF NOT EXISTS listing text NOT NULL DEFAULT 'current' CHECK (listing IN ('current', 'archive')),
  ADD COLUMN IF NOT EXISTS places_orders boolean NOT NULL DEFAULT false CHECK (places_orders = false),
  ADD COLUMN IF NOT EXISTS timeframe_until timestamptz,
  ADD COLUMN IF NOT EXISTS presented_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS age_stamp timestamptz;
