-- A Playbook match on a live venue becomes a real proposal that waits for the holder.
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS playbook_entry_id uuid REFERENCES public.playbook_entries(id);
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS playbook_signal_id uuid REFERENCES public.playbook_signals(id);
CREATE INDEX IF NOT EXISTS proposals_playbook_entry_idx ON public.proposals (playbook_entry_id) WHERE playbook_entry_id IS NOT NULL;

ALTER TABLE public.playbook_signals ADD COLUMN IF NOT EXISTS live_proposal_id uuid REFERENCES public.proposals(id);
ALTER TABLE public.playbook_signals DROP CONSTRAINT IF EXISTS playbook_signals_live_action_check;
ALTER TABLE public.playbook_signals ADD CONSTRAINT playbook_signals_live_action_check CHECK (live_action IN ('queued','proposed','skipped','expired'));

-- Signals stay append-only, with one exception: a queued live decision is
-- settled exactly once (proposed, skipped or expired). Nothing else changes.
CREATE OR REPLACE FUNCTION public.playbook_signals_settle_once()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'rows in playbook_signals are never deleted';
  END IF;
  IF OLD.live_action <> 'queued' OR NEW.live_action = 'queued'
     OR NEW.id <> OLD.id OR NEW.user_id <> OLD.user_id OR NEW.entry_id <> OLD.entry_id
     OR NEW.at <> OLD.at OR NEW.signal_at <> OLD.signal_at OR NEW.asset <> OLD.asset OR NEW.venue <> OLD.venue
     OR NEW.why IS DISTINCT FROM OLD.why OR NEW.conditions IS DISTINCT FROM OLD.conditions
     OR NEW.paper_trade_id IS DISTINCT FROM OLD.paper_trade_id OR NEW.paper_detail IS DISTINCT FROM OLD.paper_detail THEN
    RAISE EXCEPTION 'rows in playbook_signals are append-only; only a queued live decision is settled, once';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS playbook_signals_append_only ON public.playbook_signals;
CREATE TRIGGER playbook_signals_append_only BEFORE UPDATE OR DELETE ON public.playbook_signals FOR EACH ROW EXECUTE FUNCTION public.playbook_signals_settle_once();