/**
 * Promotion benchmark for the Senior Technical Analysis Advisor & Chief of
 * Staff Liaison. The clock started 2026-12-02. Each 30-day month stands
 * alone and resets. Positive trades must be at least 5% more than negative
 * trades (positive count >= negative count × 1.05). That is a count bar,
 * not a compounding rate and not win-rate percentage points. A missed month
 * does not fail the 6-to-12-month look. This module only reads counts.
 */

export const PROMOTION_CLOCK_START_MS = Date.UTC(2026, 11, 2);
export const PROMOTION_CLOCK_START = "2026-12-02T00:00:00.000Z";
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MONTH_MS = 30 * DAY_MS;
export const WEEK_MS = 7 * DAY_MS;
export const MONTHS_PER_YEAR = 12;
export const MIN_EVALUATION_MONTHS = 6;
export const EVALUATION_MONTHS = 12;
export const COUNT_BAR_NUMERATOR = 21;
export const COUNT_BAR_DENOMINATOR = 20;

export const CURRENT_TITLE = "Senior Technical Analysis Advisor & Chief of Staff Liaison";
export const PROMOTION_TITLE = "Lead Technical Analyst";
export const COUNT_BAR_LABEL = "positive count >= negative count × 1.05";

export type MonthVerdict = "pass" | "fail" | "no_trades" | "unreadable";

export interface StoredMonthCount {
  readonly periodStart: string;
  readonly positive: unknown;
  readonly negative: unknown;
}

export interface CountPoint {
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly positive: number;
  readonly negative: number;
  readonly benchmark: number;
}

export interface MonthPoint {
  readonly index: number;
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly positive: number | null;
  readonly negative: number | null;
  readonly benchmark: number | null;
  readonly verdict: MonthVerdict;
  readonly closed: boolean;
}

export interface YearPoint extends CountPoint {
  readonly passed: number;
  readonly failed: number;
  readonly missed: number;
  readonly unreadable: number;
  readonly openEmpty: number;
}

export interface PromotionEvaluation {
  readonly completedMonths: number;
  readonly passed: number;
  readonly failed: number;
  readonly missed: number;
  readonly unreadable: number;
  readonly openEmpty: number;
}

export interface PromotionBenchmarkView {
  readonly clockStart: typeof PROMOTION_CLOCK_START;
  readonly currentTitle: typeof CURRENT_TITLE;
  readonly promotionTitle: typeof PROMOTION_TITLE;
  readonly displayedTitle: string;
  readonly countBarLabel: typeof COUNT_BAR_LABEL;
  readonly met: boolean;
  readonly reason: string;
  readonly weeks: readonly CountPoint[];
  readonly months: readonly MonthPoint[];
  readonly years: readonly YearPoint[];
  readonly evaluation: PromotionEvaluation;
}

export function requiredPositiveCount(negative: number): number {
  return (negative * COUNT_BAR_NUMERATOR) / COUNT_BAR_DENOMINATOR;
}

export function meetsCountBar(positive: number, negative: number): boolean {
  return positive * COUNT_BAR_DENOMINATOR >= negative * COUNT_BAR_NUMERATOR;
}

function wholeCount(value: unknown): number | null {
  const numeric =
    typeof value === "string" && /^(0|[1-9]\d{0,9})$/.test(value) ? Number(value) : value;
  if (typeof numeric !== "number" || !Number.isInteger(numeric) || numeric < 0) return null;
  if (!Number.isSafeInteger(numeric * COUNT_BAR_NUMERATOR)) return null;
  return numeric;
}

function periodIndex(periodStart: string): number | null {
  const day = periodStart.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(ms)) return null;
  const delta = ms - PROMOTION_CLOCK_START_MS;
  if (delta < 0 || delta % MONTH_MS !== 0) return null;
  return delta / MONTH_MS;
}

function periodsStarted(nowMs: number, sizeMs: number): number {
  if (!Number.isFinite(nowMs) || nowMs < PROMOTION_CLOCK_START_MS) return 0;
  return Math.floor((nowMs - PROMOTION_CLOCK_START_MS) / sizeMs) + 1;
}

interface ResolvedMonth {
  readonly positive: number | null;
  readonly negative: number | null;
  readonly verdict: MonthVerdict;
}

function resolveStored(stored: readonly StoredMonthCount[]): Map<number, ResolvedMonth> {
  const seen = new Map<number, ResolvedMonth>();
  for (const row of stored) {
    if (row === null || typeof row !== "object") continue;
    const index = periodIndex(String(row.periodStart ?? ""));
    if (index === null) continue;
    const positive = wholeCount(row.positive);
    const negative = wholeCount(row.negative);
    const prior = seen.get(index);
    if (prior || positive === null || negative === null) {
      seen.set(index, { positive: null, negative: null, verdict: "unreadable" });
      continue;
    }
    const verdict: MonthVerdict =
      positive === 0 && negative === 0
        ? "no_trades"
        : meetsCountBar(positive, negative)
          ? "pass"
          : "fail";
    seen.set(index, { positive, negative, verdict });
  }
  return seen;
}

function monthPoint(
  index: number,
  nowMs: number,
  resolved: Map<number, ResolvedMonth>,
): MonthPoint {
  const startMs = PROMOTION_CLOCK_START_MS + index * MONTH_MS;
  const endMs = startMs + MONTH_MS;
  const row = resolved.get(index) ?? { positive: 0, negative: 0, verdict: "no_trades" as const };
  return {
    index,
    label: `Month ${index + 1}`,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    positive: row.positive,
    negative: row.negative,
    benchmark:
      row.positive === null || row.negative === null ? null : requiredPositiveCount(row.negative),
    verdict: row.verdict,
    closed: endMs <= nowMs,
  };
}

function emptyEvaluation(): PromotionEvaluation {
  return { completedMonths: 0, passed: 0, failed: 0, missed: 0, unreadable: 0, openEmpty: 0 };
}

function evaluate(months: readonly MonthPoint[]): PromotionEvaluation {
  let completedMonths = 0;
  let passed = 0;
  let failed = 0;
  let missed = 0;
  let unreadable = 0;
  let openEmpty = 0;
  for (const month of months) {
    if (month.index >= EVALUATION_MONTHS) continue;
    if (month.closed) completedMonths += 1;
    if (month.verdict === "pass") passed += 1;
    else if (month.verdict === "fail") failed += 1;
    else if (month.verdict === "unreadable") unreadable += 1;
    else if (month.closed) missed += 1;
    else openEmpty += 1;
  }
  return { completedMonths, passed, failed, missed, unreadable, openEmpty };
}

function standing(
  evaluation: PromotionEvaluation,
  started: boolean,
): { met: boolean; reason: string } {
  if (!started) return { met: false, reason: "The clock has not started." };
  if (evaluation.unreadable > 0)
    return { met: false, reason: "A stored month could not be read. The benchmark is not met." };
  if (evaluation.failed > 0)
    return { met: false, reason: "A 30-day month missed the +5% count bar." };
  if (evaluation.completedMonths < MIN_EVALUATION_MONTHS) {
    return {
      met: false,
      reason: "Fewer than 6 months have completed. A missed month does not fail the evaluation.",
    };
  }
  if (evaluation.passed < 1)
    return { met: false, reason: "No 30-day month has documented trades that clear the bar." };
  return {
    met: true,
    reason: "The 6-to-12-month benchmark is met. Promotion is to Lead Technical Analyst.",
  };
}

function yearPoint(index: number, months: readonly MonthPoint[]): YearPoint {
  const startMs = PROMOTION_CLOCK_START_MS + index * MONTHS_PER_YEAR * MONTH_MS;
  const endMs = startMs + MONTHS_PER_YEAR * MONTH_MS;
  const inside = months.filter((month) => Math.floor(month.index / MONTHS_PER_YEAR) === index);
  let positive = 0;
  let negative = 0;
  const tally = { passed: 0, failed: 0, missed: 0, unreadable: 0, openEmpty: 0 };
  for (const month of inside) {
    if (month.verdict === "unreadable" || month.positive === null || month.negative === null) {
      tally.unreadable += 1;
      continue;
    }
    positive += month.positive;
    negative += month.negative;
    if (month.verdict === "pass") tally.passed += 1;
    else if (month.verdict === "fail") tally.failed += 1;
    else if (month.closed) tally.missed += 1;
    else tally.openEmpty += 1;
  }
  return {
    label: `Year ${index + 1}`,
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    positive,
    negative,
    benchmark: requiredPositiveCount(negative),
    ...tally,
  };
}

export function buildPromotionBenchmark(
  stored: readonly StoredMonthCount[],
  nowMs: number,
): PromotionBenchmarkView {
  const monthsStarted = periodsStarted(nowMs, MONTH_MS);
  const weeksStarted = periodsStarted(nowMs, WEEK_MS);
  const resolved = resolveStored(stored);
  const months = Array.from({ length: monthsStarted }, (_, index) =>
    monthPoint(index, nowMs, resolved),
  );
  const weeks: CountPoint[] = Array.from({ length: weeksStarted }, (_, index) => {
    const startMs = PROMOTION_CLOCK_START_MS + index * WEEK_MS;
    return {
      label: `Week ${index + 1}`,
      start: new Date(startMs).toISOString(),
      end: new Date(startMs + WEEK_MS).toISOString(),
      positive: 0,
      negative: 0,
      benchmark: 0,
    };
  });
  const yearsStarted =
    monthsStarted === 0 ? 0 : Math.floor((monthsStarted - 1) / MONTHS_PER_YEAR) + 1;
  const years = Array.from({ length: yearsStarted }, (_, index) => yearPoint(index, months));
  const evaluation = monthsStarted === 0 ? emptyEvaluation() : evaluate(months);
  const { met, reason } = standing(evaluation, monthsStarted > 0);
  return {
    clockStart: PROMOTION_CLOCK_START,
    currentTitle: CURRENT_TITLE,
    promotionTitle: PROMOTION_TITLE,
    displayedTitle: met ? PROMOTION_TITLE : CURRENT_TITLE,
    countBarLabel: COUNT_BAR_LABEL,
    met,
    reason,
    weeks,
    months,
    years,
    evaluation,
  };
}
