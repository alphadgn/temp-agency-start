-- Monthly positive and negative trade counts for the promotion benchmark.
-- One row per 30-day month from 2026-12-02. Seeded at zero: no trade outcome
-- is invented. Service role may read. This table has no order path.

CREATE TABLE IF NOT EXISTS public.promotion_benchmark_months (
  period_index integer PRIMARY KEY CHECK (period_index >= 0),
  period_start date NOT NULL UNIQUE,
  positive_count integer NOT NULL DEFAULT 0 CHECK (positive_count >= 0),
  negative_count integer NOT NULL DEFAULT 0 CHECK (negative_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT ON public.promotion_benchmark_months TO service_role;
REVOKE ALL ON public.promotion_benchmark_months FROM PUBLIC, anon, authenticated;
ALTER TABLE public.promotion_benchmark_months ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS promotion_benchmark_months_server_only ON public.promotion_benchmark_months;
CREATE POLICY promotion_benchmark_months_server_only ON public.promotion_benchmark_months
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

INSERT INTO public.promotion_benchmark_months (period_index, period_start, positive_count, negative_count)
SELECT i, (DATE '2026-12-02' + (i * 30))::date, 0, 0
FROM generate_series(0, 11) AS i
ON CONFLICT (period_index) DO NOTHING;
