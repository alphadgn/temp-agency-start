ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS filled_shares integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS avg_fill_cents numeric,
  ADD COLUMN IF NOT EXISTS venue_status text,
  ADD COLUMN IF NOT EXISTS last_reconciled_at timestamp with time zone,
  ADD COLUMN IF NOT EXISTS symbol text,
  ADD COLUMN IF NOT EXISTS bucket text,
  ADD COLUMN IF NOT EXISTS expiry_at timestamp with time zone;

CREATE INDEX IF NOT EXISTS proposals_user_state_idx ON public.proposals (user_id, state);
CREATE INDEX IF NOT EXISTS proposals_bucket_idx ON public.proposals (user_id, bucket);