ALTER TABLE public.proposals
  ADD COLUMN IF NOT EXISTS approve_token_hash text,
  ADD COLUMN IF NOT EXISTS reject_token_hash text,
  ADD COLUMN IF NOT EXISTS token_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS decided_via text;

CREATE UNIQUE INDEX IF NOT EXISTS proposals_approve_token_hash_idx ON public.proposals (approve_token_hash);
CREATE UNIQUE INDEX IF NOT EXISTS proposals_reject_token_hash_idx ON public.proposals (reject_token_hash);
CREATE INDEX IF NOT EXISTS proposals_user_state_idx ON public.proposals (user_id, state, created_at DESC);
CREATE INDEX IF NOT EXISTS proposals_condition_idx ON public.proposals (user_id, condition_id, created_at DESC);

GRANT ALL ON public.proposals TO service_role;
GRANT ALL ON public.employment_events TO service_role;
GRANT ALL ON public.profiles TO service_role;
GRANT ALL ON public.strategies TO service_role;