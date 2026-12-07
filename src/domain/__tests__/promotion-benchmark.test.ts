import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PromotionBenchmarkReport } from "@/components/PromotionBenchmarkReport";

import {
  buildPromotionBenchmark,
  COUNT_BAR_LABEL,
  CURRENT_TITLE,
  EVALUATION_MONTHS,
  meetsCountBar,
  MONTH_MS,
  PROMOTION_CLOCK_START_MS,
  PROMOTION_TITLE,
  requiredPositiveCount,
  type StoredMonthCount,
} from "@/domain/promotion-benchmark";

const CLOCK = PROMOTION_CLOCK_START_MS;
const DURING_FIRST_MONTH = Date.parse("2026-12-07T05:22:00.000Z");
const SIX_MONTHS = CLOCK + 6 * MONTH_MS;

function day(index: number): string {
  return new Date(CLOCK + index * MONTH_MS).toISOString().slice(0, 10);
}

function row(index: number, positive: unknown, negative: unknown): StoredMonthCount {
  return { periodStart: day(index), positive, negative };
}

describe("promotion count bar", () => {
  it("needs 105 positive trades when 100 are negative", () => {
    expect(requiredPositiveCount(100)).toBe(105);
    expect(meetsCountBar(105, 100)).toBe(true);
    expect(meetsCountBar(104, 100)).toBe(false);
  });

  it("does not treat a 51 percent win rate as clearing a 5 percent count bar", () => {
    expect(meetsCountBar(51, 49)).toBe(false);
  });

  it("passes a month of only positive trades", () => {
    expect(meetsCountBar(1, 0)).toBe(true);
  });
});

describe("promotion benchmark graph", () => {
  it("starts at zero during the first month when no trades are stored", () => {
    const view = buildPromotionBenchmark([], DURING_FIRST_MONTH);
    expect(view.weeks).toHaveLength(1);
    expect(view.months).toHaveLength(1);
    expect(view.years).toHaveLength(1);
    expect(view.months[0]).toMatchObject({
      positive: 0,
      negative: 0,
      benchmark: 0,
      verdict: "no_trades",
      closed: false,
    });
    expect(view.weeks[0]).toMatchObject({ positive: 0, negative: 0, benchmark: 0 });
    expect(view.years[0]).toMatchObject({ positive: 0, negative: 0, benchmark: 0, openEmpty: 1 });
    expect(view.met).toBe(false);
    expect(view.displayedTitle).toBe(CURRENT_TITLE);
    expect(view.countBarLabel).toBe(COUNT_BAR_LABEL);
  });

  it("keeps a stored month on the month and the year, and does not split it into weeks", () => {
    const view = buildPromotionBenchmark([row(0, 105, 100)], DURING_FIRST_MONTH);
    expect(view.months[0]).toMatchObject({
      positive: 105,
      negative: 100,
      benchmark: 105,
      verdict: "pass",
    });
    expect(view.years[0]).toMatchObject({
      positive: 105,
      negative: 100,
      benchmark: 105,
      passed: 1,
    });
    expect(view.weeks.every((week) => week.positive === 0 && week.negative === 0)).toBe(true);
  });

  it("resets each month instead of compounding the previous bar", () => {
    const view = buildPromotionBenchmark([row(0, 105, 100), row(1, 10, 10)], CLOCK + 2 * MONTH_MS);
    expect(view.months[0]?.verdict).toBe("pass");
    expect(view.months[1]).toMatchObject({
      positive: 10,
      negative: 10,
      benchmark: 10.5,
      verdict: "fail",
    });
  });

  it("reads numeric strings and ignores a date that is not a 30-day boundary", () => {
    const view = buildPromotionBenchmark(
      [row(0, "105", "100"), { periodStart: "2026-12-03", positive: 50, negative: 1 }],
      DURING_FIRST_MONTH,
    );
    expect(view.months[0]).toMatchObject({ positive: 105, negative: 100, verdict: "pass" });
    expect(view.years[0]?.positive).toBe(105);
  });

  it("blocks the benchmark when a stored month cannot be read", () => {
    const stored = [row(0, 105, 100), row(0, 1, 0), row(1, -1, 0)];
    const atSix = buildPromotionBenchmark(stored, SIX_MONTHS);
    expect(atSix.months[0]?.verdict).toBe("unreadable");
    expect(atSix.months[1]?.verdict).toBe("unreadable");
    expect(atSix.met).toBe(false);
    expect(atSix.reason).toContain("could not be read");
  });

  it("does not let a missed month fail, and does not promote before six completed months", () => {
    const passes = [row(0, 105, 100)];
    const early = buildPromotionBenchmark(passes, SIX_MONTHS - 1);
    expect(early.evaluation.completedMonths).toBe(5);
    expect(early.met).toBe(false);
    expect(early.reason).toContain("Fewer than 6 months");

    const ready = buildPromotionBenchmark(passes, SIX_MONTHS);
    expect(ready.evaluation.completedMonths).toBe(6);
    expect(ready.evaluation.passed).toBe(1);
    expect(ready.evaluation.missed).toBe(5);
    expect(ready.evaluation.openEmpty).toBe(1);
    expect(ready.met).toBe(true);
    expect(ready.displayedTitle).toBe(PROMOTION_TITLE);
  });

  it("does not promote when every completed month was missed", () => {
    const view = buildPromotionBenchmark([], SIX_MONTHS);
    expect(view.evaluation.missed).toBe(6);
    expect(view.met).toBe(false);
    expect(view.reason).toContain("No 30-day month");
  });

  it("keeps a failed month failed even when the annual sum clears the bar", () => {
    const stored = [row(0, 300, 100), row(1, 0, 50)];
    const view = buildPromotionBenchmark(stored, SIX_MONTHS);
    expect(view.months[1]?.verdict).toBe("fail");
    expect(view.years[0]?.positive).toBe(300);
    expect(view.years[0]?.negative).toBe(150);
    expect(meetsCountBar(view.years[0]!.positive, view.years[0]!.negative)).toBe(true);
    expect(view.met).toBe(false);
    expect(view.reason).toContain("missed the +5% count bar");
  });

  it("judges only the first 12 months", () => {
    const stored = Array.from({ length: EVALUATION_MONTHS }, (_, index) => row(index, 105, 100));
    stored.push(row(12, 0, 100));
    const view = buildPromotionBenchmark(stored, CLOCK + 13 * MONTH_MS);
    expect(view.months[12]?.verdict).toBe("fail");
    expect(view.met).toBe(true);
    expect(view.evaluation.failed).toBe(0);
    expect(view.evaluation.passed).toBe(12);
  });

  it("is empty before the clock", () => {
    const view = buildPromotionBenchmark([row(0, 105, 100)], CLOCK - 1);
    expect(view.weeks).toEqual([]);
    expect(view.months).toEqual([]);
    expect(view.years).toEqual([]);
    expect(view.met).toBe(false);
    expect(view.reason).toContain("has not started");
  });
});

describe("promotion benchmark wiring", () => {
  it("keeps the migration additive, seeded empty, and service-role only", () => {
    const sql = readFileSync(
      new URL("../../../drizzle/migrations/0062_promotion_benchmark_months.sql", import.meta.url),
      "utf8",
    );
    const journal = readFileSync(
      new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url),
      "utf8",
    );
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.promotion_benchmark_months");
    expect(sql).toContain("period_start date NOT NULL UNIQUE");
    expect(sql).toContain("positive_count integer NOT NULL DEFAULT 0");
    expect(sql).toContain("negative_count integer NOT NULL DEFAULT 0");
    expect(sql).toContain("DATE '2026-12-02'");
    expect(sql).toContain("VALUES (DATE '2026-12-02', 0, 0)");
    expect(sql).toContain("promotion_benchmark_months_server_only");
    expect(sql).toContain("USING (false)");
    expect(sql).toContain("WITH CHECK (false)");
    expect(sql).toContain(
      "GRANT SELECT, INSERT, UPDATE ON public.promotion_benchmark_months TO service_role",
    );
    expect(sql).toContain(
      "REVOKE ALL ON public.promotion_benchmark_months FROM PUBLIC, anon, authenticated",
    );
    expect(sql).not.toMatch(/GRANT\s+DELETE/i);
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(journal).toContain("0062_promotion_benchmark_months");
  });

  it("shows weekly, monthly, and annual counts together for super admins only", () => {
    const page = readFileSync(
      new URL("../../routes/_authenticated/admin.tsx", import.meta.url),
      "utf8",
    );
    const panel = readFileSync(
      new URL("../../components/PromotionBenchmarkReport.tsx", import.meta.url),
      "utf8",
    );
    const domain = readFileSync(new URL("../promotion-benchmark.ts", import.meta.url), "utf8");
    const functions = readFileSync(
      new URL("../../lib/admin.functions.ts", import.meta.url),
      "utf8",
    );
    const guide = readFileSync(
      new URL("../../content/help-desk-guide.md", import.meta.url),
      "utf8",
    );
    expect(page).toContain('tab === "promotion benchmark" && staff.role === "super_admin"');
    expect(panel).toContain("Weekly");
    expect(panel).toContain("Monthly");
    expect(panel).toContain("Annual");
    expect(panel).not.toMatch(/<select|periodFilter|setHorizon/);
    expect(panel).toContain("does not place, approve, or cancel a trade");
    expect(domain).not.toMatch(
      /from ["']@\/lib|placeSpotOrder|confirmCore|LIVE_ROUTE_ACTIVE|live_kill_switch/,
    );
    const handler = functions.slice(functions.indexOf("export const adminPromotionBenchmark"));
    expect(handler.indexOf('role !== "super_admin"')).toBeGreaterThan(-1);
    expect(handler.indexOf('role !== "super_admin"')).toBeLessThan(
      handler.indexOf("promotion_benchmark_months"),
    );
    expect(handler).not.toMatch(/placeSpotOrder|confirmCore|LIVE_ROUTE_ACTIVE|live_kill_switch/);
    expect(guide).toContain("promotion-benchmark graph");
    expect(guide).toContain("does not place, approve, or cancel a trade");
  });

  it("renders weekly, monthly, and annual counts on one view", () => {
    const view = buildPromotionBenchmark([row(0, 105, 100)], DURING_FIRST_MONTH);
    const html = renderToStaticMarkup(PromotionBenchmarkReport({ view }));
    const weekly = html.indexOf(">Weekly<");
    const monthly = html.indexOf(">Monthly<");
    const annual = html.indexOf(">Annual<");
    expect(weekly).toBeGreaterThan(-1);
    expect(monthly).toBeGreaterThan(weekly);
    expect(annual).toBeGreaterThan(monthly);
    expect(html).not.toContain("<select");
    expect(html).toContain("does not place, approve, or cancel a trade");
    expect(html).toContain(">105<");
    expect(html).toContain(">pass<");
    expect(html).toContain("Counts stay at zero");
  });
});
