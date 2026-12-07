-- Promotion benchmark counts for the Lead Technical Analyst step.
-- One row per 30-day month from 2026-12-02. Service role only.
-- Research display. This table is not an order path.

CREATE TABLE IF NOT EXISTS public.promotion_benchmark_months (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  period_start date NOT NULL UNIQUE,
  positive_count integer NOT NULL DEFAULT 0 CHECK (positive_count >= 0),
  negative_count integer NOT NULL DEFAULT 0 CHECK (negative_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_start >= DATE '2026-12-02' AND ((period_start - DATE '2026-12-02') % 30) = 0)
);

GRANT SELECT, INSERT, UPDATE ON public.promotion_benchmark_months TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.promotion_benchmark_months_id_seq TO service_role;
REVOKE ALL ON public.promotion_benchmark_months FROM PUBLIC, anon, authenticated;
ALTER TABLE public.promotion_benchmark_months ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS promotion_benchmark_months_server_only ON public.promotion_benchmark_months;
CREATE POLICY promotion_benchmark_months_server_only ON public.promotion_benchmark_months
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

INSERT INTO public.promotion_benchmark_months (period_start, positive_count, negative_count)
VALUES (DATE '2026-12-02', 0, 0)
ON CONFLICT (period_start) DO NOTHING;
