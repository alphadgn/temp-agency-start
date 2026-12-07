import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  ANNUAL_MONTHS,
  BENCHMARK_RULE,
  buildPromotionBenchmark,
  meetsCountBar,
  MONTH_MS,
  monthStartIso,
  PROMOTION_BENCHMARK_CLOCK_MS,
  PROMOTION_TITLE,
  type MonthCountInput,
} from "../promotion-benchmark";

const CLOCK = PROMOTION_BENCHMARK_CLOCK_MS;
const DAY = Date.UTC(2026, 11, 7, 12, 0, 0);

function closed(index: number, positive: number, negative: number): MonthCountInput {
  return { periodIndex: index, periodStart: monthStartIso(index), positive, negative };
}

describe("promotion benchmark counts", () => {
  it("starts the clock on 2026-12-02 and keeps a 30-day month", () => {
    expect(monthStartIso(0)).toBe("2026-12-02");
    expect(monthStartIso(1)).toBe("2027-01-01");
    expect(monthStartIso(2)).toBe("2027-01-31");
    expect(MONTH_MS).toBe(30 * 24 * 60 * 60 * 1000);
  });

  it("uses a count bar of 1.05, not win-rate percentage points", () => {
    expect(meetsCountBar(105, 100)).toBe(true);
    expect(meetsCountBar(104, 100)).toBe(false);
    expect(meetsCountBar(21, 20)).toBe(true);
    expect(meetsCountBar(20, 20)).toBe(false);
    expect(meetsCountBar(2, 1)).toBe(true);
    expect(meetsCountBar(1, 1)).toBe(false);
    // 51 wins and 49 losses is one percentage point above a 50% win rate, and still short of × 1.05.
    expect(meetsCountBar(51, 49)).toBe(false);
  });

  it("starts at zero and shows weekly, monthly, and annual together", () => {
    const view = buildPromotionBenchmark([], DAY);
    expect(view.tradesRecorded).toBe(0);
    expect(view.weekly.length).toBeGreaterThan(0);
    expect(view.monthly).toHaveLength(ANNUAL_MONTHS);
    expect(view.annual).toHaveLength(1);
    expect(view.monthly.every((month) => month.positive === 0 && month.negative === 0)).toBe(true);
    expect(
      view.weekly.every((week) => week.positive === 0 && week.negative === 0 && week.countsKnown),
    ).toBe(true);
    expect(view.annual[0]).toMatchObject({
      positive: 0,
      negative: 0,
      benchmarkMet: false,
      automaticFail: false,
      review: "before_review",
    });
    expect(view.monthly[0]!.standing).toBe("in_progress");
    expect(view.monthly[1]!.standing).toBe("upcoming");
    expect(view.weekly[0]).toMatchObject({ standing: "recorded", start: "2026-12-02" });
    expect(view.weekly[1]!.standing).toBe("upcoming");
    expect(view.promotionTitle).toBe(PROMOTION_TITLE);
    expect(BENCHMARK_RULE).toContain("does not grant the promotion");
  });

  it("passes 105 of 100, fails 104 of 100, and does not carry one month into the next", () => {
    const now = CLOCK + 2 * MONTH_MS;
    const view = buildPromotionBenchmark([closed(0, 105, 100), closed(1, 104, 100)], now);
    expect(view.monthly[0]).toMatchObject({
      standing: "pass",
      benchmarkPositive: 105,
      metBar: true,
    });
    expect(view.monthly[1]).toMatchObject({
      standing: "fail",
      benchmarkPositive: 105,
      metBar: false,
    });
    expect(view.monthly[0]!.positive).toBe(105);
    expect(view.monthly[2]!.standing).toBe("in_progress");
    expect(view.annual[0]).toMatchObject({
      positive: 209,
      negative: 200,
      passed: 1,
      failed: 1,
      automaticFail: true,
      benchmarkMet: false,
    });
  });

  it("treats a closed month with no trades as missed, and a miss does not fail the review", () => {
    const now = CLOCK + 6 * MONTH_MS;
    const missed = buildPromotionBenchmark([], now);
    expect(missed.monthly.slice(0, 6).every((month) => month.standing === "missed")).toBe(true);
    expect(missed.monthly[6]!.standing).toBe("in_progress");
    expect(missed.annual[0]).toMatchObject({
      missed: 6,
      failed: 0,
      completed: 6,
      review: "under_review",
      automaticFail: false,
      benchmarkMet: false,
    });

    const rows = [0, 1, 2, 3, 4].map((index) => closed(index, 105, 100));
    const met = buildPromotionBenchmark(rows, now);
    expect(met.monthly[5]!.standing).toBe("missed");
    expect(met.annual[0]).toMatchObject({
      passed: 5,
      missed: 1,
      failed: 0,
      benchmarkMet: true,
      automaticFail: false,
    });
  });

  it("does not meet the benchmark before six completed months or while a month is still failing", () => {
    const early = buildPromotionBenchmark(
      [0, 1, 2, 3, 4].map((index) => closed(index, 21, 20)),
      CLOCK + 5 * MONTH_MS,
    );
    expect(early.annual[0]).toMatchObject({
      passed: 5,
      completed: 5,
      review: "before_review",
      benchmarkMet: false,
    });

    const openFail = buildPromotionBenchmark(
      [...[0, 1, 2, 3, 4, 5].map((index) => closed(index, 21, 20)), closed(6, 1, 100)],
      CLOCK + 6 * MONTH_MS + 24 * 60 * 60 * 1000,
    );
    expect(openFail.monthly[6]!.standing).toBe("failing");
    expect(openFail.annual[0]).toMatchObject({
      passed: 6,
      openFailing: 1,
      automaticFail: false,
      benchmarkMet: false,
    });
  });

  it("keeps the next year on its own counts", () => {
    const rows = Array.from({ length: 12 }, (_, index) => closed(index, 21, 20));
    const view = buildPromotionBenchmark(rows, CLOCK + 12 * MONTH_MS);
    expect(view.annual).toHaveLength(2);
    expect(view.annual[0]).toMatchObject({
      positive: 252,
      negative: 240,
      passed: 12,
      review: "closed",
      benchmarkMet: true,
      automaticFail: false,
    });
    expect(view.annual[1]).toMatchObject({
      positive: 0,
      negative: 0,
      passed: 0,
      benchmarkMet: false,
      review: "before_review",
    });
    expect(view.monthly[12]!.standing).toBe("in_progress");
  });

  it("does not split a traded month across its weeks", () => {
    const view = buildPromotionBenchmark([closed(0, 3, 1)], DAY);
    expect(view.weekly[0]).toMatchObject({
      countsKnown: false,
      positive: null,
      negative: null,
      standing: "unsplit",
    });
    expect(view.weekly.find((week) => week.start === "2027-01-06")).toMatchObject({
      countsKnown: true,
      positive: 0,
      negative: 0,
    });
    expect(view.monthly[0]).toMatchObject({ standing: "passing", positive: 3, negative: 1 });
  });

  it("rejects a count that is not a recorded whole number", () => {
    expect(() =>
      buildPromotionBenchmark([{ periodIndex: 0, positive: -1, negative: 0 }], DAY),
    ).toThrow(/whole number/);
    expect(() => buildPromotionBenchmark([closed(0, 1, 0), closed(0, 2, 0)], DAY)).toThrow(
      /duplicated/,
    );
    expect(() =>
      buildPromotionBenchmark(
        [{ periodIndex: 1, periodStart: "2026-12-02", positive: 0, negative: 0 }],
        DAY,
      ),
    ).toThrow(/clock/);
  });
});

describe("promotion benchmark wiring", () => {
  it("keeps the monthly store server-only and seeded empty from the clock", () => {
    const sql = readFileSync(
      new URL("../../../drizzle/migrations/0062_promotion_benchmark_months.sql", import.meta.url),
      "utf8",
    );
    const journal = readFileSync(
      new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url),
      "utf8",
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.promotion_benchmark_months");
    expect(sql).toContain("positive_count integer NOT NULL DEFAULT 0");
    expect(sql).toContain("negative_count integer NOT NULL DEFAULT 0");
    expect(sql).toContain("DATE '2026-12-02'");
    expect(sql).toContain("generate_series(0, 11)");
    expect(sql).toContain("ON CONFLICT (period_index) DO NOTHING");
    expect(sql).toContain("GRANT SELECT ON public.promotion_benchmark_months TO service_role");
    expect(sql).toContain(
      "REVOKE ALL ON public.promotion_benchmark_months FROM PUBLIC, anon, authenticated",
    );
    expect(sql).toContain("promotion_benchmark_months_server_only");
    expect(sql).not.toContain("DROP TABLE");
    expect(sql).not.toContain("live_kill_switch");
    expect(sql).not.toContain("LIVE_ROUTE_ACTIVE");
    expect(journal).toContain("0062_promotion_benchmark_months");
  });

  it("shows all three periods on the super-admin dashboard without a timeframe filter", () => {
    const panel = readFileSync(
      new URL("../../components/PromotionBenchmarkPanel.tsx", import.meta.url),
      "utf8",
    );
    const admin = readFileSync(
      new URL("../../routes/_authenticated/admin.tsx", import.meta.url),
      "utf8",
    );
    const server = readFileSync(
      new URL("../../lib/promotion-benchmark.server.ts", import.meta.url),
      "utf8",
    );
    expect(panel).toContain('title="Weekly"');
    expect(panel).toContain('title="Monthly"');
    expect(panel).toContain('title="Annual"');
    expect(panel).not.toContain("<select");
    expect(panel).not.toContain("useState");
    expect(admin).toContain('tab === "promotion benchmark" && staff.role === "super_admin"');
    expect(server).toContain('from("promotion_benchmark_months")');
    expect(server).not.toContain(".insert(");
    expect(server).not.toContain(".update(");
    expect(server).not.toContain(".delete(");
    expect(server).not.toContain("confirmCore");
    expect(server).not.toContain("LIVE_ROUTE_ACTIVE");
    expect(server).not.toContain("placeSpotOrder");
  });
});
