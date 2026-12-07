import {
  buildPromotionBenchmark,
  type MonthCountInput,
  type PromotionBenchmark,
} from "@/domain/promotion-benchmark";

/**
 * Read the monthly promotion-benchmark counts. Service role only, after the
 * caller has already been checked as super_admin. This file never places,
 * approves, or cancels a trade and never writes a count.
 */
export async function readPromotionBenchmark(now = Date.now()): Promise<PromotionBenchmark> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const rows: MonthCountInput[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin
      .from("promotion_benchmark_months")
      .select("period_index, period_start, positive_count, negative_count")
      .order("period_index", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error("Promotion benchmark months could not be read");
    for (const row of data ?? []) {
      rows.push({
        periodIndex: row.period_index,
        periodStart: String(row.period_start).slice(0, 10),
        positive: row.positive_count,
        negative: row.negative_count,
      });
    }
    if (!data || data.length < 1000) break;
  }
  return buildPromotionBenchmark(rows, now);
}
