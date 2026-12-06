-- Career ladder: a Chief pass files a paper setup. Service role only.
-- The file cannot be armed and cannot leave paper. Muse review copies may be
-- deleted; the filed original is not deleted from this table.

ALTER TABLE public.think_tank_recommendations DROP CONSTRAINT IF EXISTS think_tank_recommendations_status_check;
ALTER TABLE public.think_tank_recommendations ADD CONSTRAINT think_tank_recommendations_status_check
  CHECK (status IN (
    'pending',
    'live_indicator_eval',
    'sent_back',
    'stricken_backtest_only',
    'accepted',
    'rejected',
    'withdrawn',
    'filed',
    'muse_review'
  ));

-- Safe to re-run: these objects were already applied to the database before the history row was written.
CREATE TABLE IF NOT EXISTS public.think_tank_strategy_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  finding_key text NOT NULL UNIQUE,
  recommendation_id uuid,
  title text NOT NULL,
  setup jsonb NOT NULL DEFAULT '{}'::jsonb,
  armed boolean NOT NULL DEFAULT false CHECK (armed = false),
  mode text NOT NULL DEFAULT 'paper' CHECK (mode = 'paper'),
  paper_only boolean NOT NULL DEFAULT true CHECK (paper_only = true),
  amendment jsonb,
  amended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.think_tank_strategy_files TO service_role;
REVOKE ALL ON public.think_tank_strategy_files FROM PUBLIC, anon, authenticated;
ALTER TABLE public.think_tank_strategy_files ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS think_tank_strategy_files_server_only ON public.think_tank_strategy_files;
CREATE POLICY think_tank_strategy_files_server_only ON public.think_tank_strategy_files
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
