-- Muse Think Tank cycles and independent QC recommendations.
-- Additive only. service_role reads and writes; anon and authenticated are denied.
-- A stricken finding stays in this table for backtesting. Nothing here is a delete path.

CREATE TABLE IF NOT EXISTS public.think_tank_cycles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slot_key text NOT NULL UNIQUE,
  scheduled_for timestamptz NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  status text NOT NULL CHECK (status IN ('running', 'awaiting_muse', 'completed', 'failed')),
  stages jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw_source_refs jsonb NOT NULL DEFAULT '{}'::jsonb,
  live_indicator_scorecard jsonb,
  passed_count int NOT NULL DEFAULT 0 CHECK (passed_count >= 0),
  sent_back_count int NOT NULL DEFAULT 0 CHECK (sent_back_count >= 0),
  stricken_count int NOT NULL DEFAULT 0 CHECK (stricken_count >= 0),
  muse_notified_at timestamptz,
  report_summary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT ALL ON public.think_tank_cycles TO service_role;
REVOKE ALL ON public.think_tank_cycles FROM PUBLIC, anon, authenticated;
ALTER TABLE public.think_tank_cycles ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'think_tank_cycles' AND policyname = 'think_tank_cycles_server_only'
  ) THEN
    CREATE POLICY think_tank_cycles_server_only ON public.think_tank_cycles
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.think_tank_recommendations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid REFERENCES public.think_tank_cycles (id),
  finding_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN (
    'qc_verdict', 'recommendation', 'flag_comment', 'parameter_change', 'knowledge_update', 'report_note'
  )),
  status text NOT NULL CHECK (status IN (
    'pending', 'live_indicator_eval', 'sent_back', 'stricken_backtest_only', 'accepted', 'rejected', 'withdrawn'
  )),
  title text NOT NULL,
  rationale text NOT NULL,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  comparison_evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  fail_count int NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  blocked_from_reentry boolean NOT NULL DEFAULT false,
  stricken_at timestamptz,
  live_indicator_scorecard jsonb,
  related_flag_id uuid,
  related_report_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid
);

GRANT ALL ON public.think_tank_recommendations TO service_role;
REVOKE ALL ON public.think_tank_recommendations FROM PUBLIC, anon, authenticated;
ALTER TABLE public.think_tank_recommendations ENABLE ROW LEVEL SECURITY;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'think_tank_recommendations' AND policyname = 'think_tank_recommendations_server_only'
  ) THEN
    CREATE POLICY think_tank_recommendations_server_only ON public.think_tank_recommendations
      AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS think_tank_recommendations_finding_key
  ON public.think_tank_recommendations (finding_key);

CREATE INDEX IF NOT EXISTS think_tank_recommendations_status_created
  ON public.think_tank_recommendations (status, created_at DESC);

CREATE INDEX IF NOT EXISTS think_tank_recommendations_blocked_reentry
  ON public.think_tank_recommendations (blocked_from_reentry)
  WHERE blocked_from_reentry = true;
