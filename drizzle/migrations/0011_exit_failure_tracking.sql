ALTER TABLE public.positions
  ADD COLUMN IF NOT EXISTS exit_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS exit_last_error text,
  ADD COLUMN IF NOT EXISTS exit_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS exit_alerted_at timestamptz,
  ADD COLUMN IF NOT EXISTS protection_failures integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS protection_error text,
  ADD COLUMN IF NOT EXISTS protection_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS protection_alerted_at timestamptz;

COMMENT ON COLUMN public.positions.exit_failures IS 'Consecutive failed exit attempts at the venue; reset on success.';
COMMENT ON COLUMN public.positions.protection_failures IS 'Consecutive failed attempts to place the native venue stop for a live position.';