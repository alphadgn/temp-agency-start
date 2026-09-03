ALTER TABLE public.strategies
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'paper',
  ADD COLUMN IF NOT EXISTS raw_text text;

ALTER TABLE public.strategies
  DROP CONSTRAINT IF EXISTS strategies_mode_check;
ALTER TABLE public.strategies
  ADD CONSTRAINT strategies_mode_check CHECK (mode IN ('paper','live'));

ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'paper';

ALTER TABLE public.proposals
  DROP CONSTRAINT IF EXISTS proposals_mode_check;
ALTER TABLE public.proposals
  ADD CONSTRAINT proposals_mode_check CHECK (mode IN ('paper','live'));

CREATE INDEX IF NOT EXISTS proposals_user_mode_state_idx ON public.proposals (user_id, mode, state);