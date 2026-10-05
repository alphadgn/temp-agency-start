ALTER TABLE public.strategies ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'reentry';
ALTER TABLE public.strategies ADD CONSTRAINT strategies_kind_check CHECK (kind IN ('reentry','pullback'));
ALTER TABLE public.strategies ADD COLUMN IF NOT EXISTS auto_exit_agreed_at timestamptz;

CREATE TABLE public.positions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  temp_id integer NOT NULL,
  proposal_id uuid UNIQUE,
  strategy_id uuid,
  venue text NOT NULL,
  mode text NOT NULL,
  pair text NOT NULL,
  symbol text NOT NULL,
  status text NOT NULL DEFAULT 'pending_entry' CHECK (status IN ('pending_entry','open','closed','cancelled')),
  opened_qty numeric NOT NULL DEFAULT 0,
  remaining_qty numeric NOT NULL DEFAULT 0,
  entry_price numeric,
  initial_stop numeric NOT NULL,
  stop_price numeric NOT NULL,
  target_price numeric,
  last_breakout_high numeric,
  trims_done integer NOT NULL DEFAULT 0,
  params jsonb NOT NULL DEFAULT '{}'::jsonb,
  protective_order_id text,
  protective_qty numeric,
  protective_price numeric,
  exit_seq integer NOT NULL DEFAULT 0,
  realised_usd numeric NOT NULL DEFAULT 0,
  close_reason text,
  last_note text,
  opened_at timestamptz,
  closed_at timestamptz,
  last_evaluated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.positions TO authenticated;
GRANT ALL ON public.positions TO service_role;
ALTER TABLE public.positions ENABLE ROW LEVEL SECURITY;
CREATE POLICY positions_select_own ON public.positions FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE INDEX positions_open_idx ON public.positions (status) WHERE status IN ('pending_entry','open');
CREATE TRIGGER positions_updated_at BEFORE UPDATE ON public.positions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();
CREATE OR REPLACE FUNCTION public.positions_never_oversell()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF NEW.remaining_qty < 0 OR NEW.remaining_qty > NEW.opened_qty THEN
    RAISE EXCEPTION 'remaining_qty must stay between 0 and opened_qty';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER positions_qty_guard BEFORE INSERT OR UPDATE ON public.positions FOR EACH ROW EXECUTE FUNCTION public.positions_never_oversell();