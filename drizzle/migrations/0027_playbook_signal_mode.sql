-- Every Playbook signal records the holder's mode used for it: paper, manual or automatic.
ALTER TABLE public.playbook_signals ADD COLUMN IF NOT EXISTS live_mode text;
ALTER TABLE public.playbook_signals DROP CONSTRAINT IF EXISTS playbook_signals_live_mode_check;
ALTER TABLE public.playbook_signals ADD CONSTRAINT playbook_signals_live_mode_check CHECK (live_mode IS NULL OR live_mode IN ('paper','manual','automatic'));
-- Automatic mode places one real order: a settled signal can now be 'placed'.
ALTER TABLE public.playbook_signals DROP CONSTRAINT IF EXISTS playbook_signals_live_action_check;
ALTER TABLE public.playbook_signals ADD CONSTRAINT playbook_signals_live_action_check CHECK (live_action IN ('queued','proposed','placed','skipped','expired'));
COMMENT ON COLUMN public.playbook_signals.live_mode IS 'Holder mode used for this signal: paper (stays paper), manual (proposal), automatic (one real order through the normal live path).';