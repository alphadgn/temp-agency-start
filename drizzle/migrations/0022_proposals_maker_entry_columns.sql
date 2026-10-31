-- Limit (maker, post-only) entries. Null = today's marketable limit GTC entry.
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS entry_order text;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS cancel_after_ms integer;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS cancel_after_at timestamptz;
ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS proposals_entry_order_check;
ALTER TABLE public.proposals ADD CONSTRAINT proposals_entry_order_check CHECK (entry_order IS NULL OR entry_order IN ('market', 'limit_post_only'));
ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS proposals_cancel_after_ms_check;
ALTER TABLE public.proposals ADD CONSTRAINT proposals_cancel_after_ms_check CHECK (cancel_after_ms IS NULL OR cancel_after_ms > 0);