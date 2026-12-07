/**
 * Promotion benchmark for the Senior Technical Analysis Advisor & Chief of
 * Staff Liaison. TheRon set it on 2026-12-02 and the clock started that day.
 * Each 30-day month stands alone and resets. The bar is a count comparison:
 * positive >= negative × 1.05 (21/20). It is not a compounding percentage and
 * not win-rate percentage points. A missed month (no trades) does not fail
 * the review. The 6-to-12-month look is descriptive: this module never grants
 * Lead Technical Analyst and never reads or writes a trade.
 */

export const PROMOTION_BENCHMARK_CLOCK_ISO = "2026-12-02T00:00:00.000Z";
export const PROMOTION_BENCHMARK_CLOCK_MS = Date.parse(PROMOTION_BENCHMARK_CLOCK_ISO);
export const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
export const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
export const ANNUAL_MONTHS = 12;
export const REVIEW_START_MONTHS = 6;
export const REVIEW_END_MONTHS = 12;
export const LIAISON_TITLE = "Senior Technical Analysis Advisor & Chief of Staff Liaison";
export const PROMOTION_TITLE = "Lead Technical Analyst";
export const BENCHMARK_SET_BY = "TheRon";
export const BENCHMARK_RULE =
  "Every 30-day month stands alone and resets. Positive trades must be at least 5% more than negative trades (positive count >= negative count × 1.05). This is not a compounding percentage and not win-rate percentage points. A missed month does not automatically fail. The review looks across 6 to 12 months. Meeting the benchmark promotes to Lead Technical Analyst. This screen does not grant the promotion and does not place, approve, or cancel a trade.";

const MAX_PERIOD_INDEX = 119;

export interface MonthCountInput {
  readonly periodIndex: number;
  readonly periodStart?: string;
  readonly positive: number;
  readonly negative: number;
}

export type MonthStanding =
  "upcoming" | "in_progress" | "passing" | "failing" | "missed" | "pass" | "fail";
export type WeekStanding = "upcoming" | "recorded" | "unsplit";
export type ReviewPhase = "before_review" | "under_review" | "closed";

export interface MonthProgress {
  readonly index: number;
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly positive: number;
  readonly negative: number;
  readonly benchmarkPositive: number;
  readonly standing: MonthStanding;
  /** True or false once the month has trades. Null when it has none, including upcoming months. */
  readonly metBar: boolean | null;
}

export interface WeekProgress {
  readonly index: number;
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly positive: number | null;
  readonly negative: number | null;
  readonly countsKnown: boolean;
  readonly standing: WeekStanding;
}

export interface YearProgress {
  readonly index: number;
  readonly label: string;
  readonly start: string;
  readonly end: string;
  readonly positive: number;
  readonly negative: number;
  readonly benchmarkPositive: number;
  readonly passed: number;
  readonly failed: number;
  readonly missed: number;
  readonly openPassing: number;
  readonly openFailing: number;
  readonly inProgress: number;
  readonly upcoming: number;
  readonly completed: number;
  readonly review: ReviewPhase;
  readonly benchmarkMet: boolean;
  readonly automaticFail: boolean;
}

export interface PromotionBenchmark {
  readonly clock: string;
  readonly setBy: string;
  readonly liaison: string;
  readonly promotionTitle: string;
  readonly rule: string;
  readonly tradesRecorded: number;
  readonly weekly: readonly WeekProgress[];
  readonly monthly: readonly MonthProgress[];
  readonly annual: readonly YearProgress[];
}

/** positive >= negative × 1.05, compared in integers as positive × 20 >= negative × 21. */
export function meetsCountBar(positive: number, negative: number): boolean {
  return positive * 20 >= negative * 21;
}

export function monthStartMs(index: number): number {
  return PROMOTION_BENCHMARK_CLOCK_MS + index * MONTH_MS;
}

export function monthStartIso(index: number): string {
  return new Date(monthStartMs(index)).toISOString().slice(0, 10);
}

export function formatBenchmark(value: number): string {
  const text = (Math.round(value * 100) / 100).toFixed(2);
  return text.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
}

function assertCount(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0)
    throw new Error(`${label} must be a whole number of trades`);
}

function horizonMonthCount(now: number, rows: readonly MonthCountInput[]): number {
  const elapsed =
    now < PROMOTION_BENCHMARK_CLOCK_MS
      ? 0
      : Math.floor((now - PROMOTION_BENCHMARK_CLOCK_MS) / MONTH_MS) + 1;
  const stored = rows.reduce((max, row) => Math.max(max, row.periodIndex + 1), 0);
  const needed = Math.max(ANNUAL_MONTHS, elapsed, stored);
  return Math.ceil(needed / ANNUAL_MONTHS) * ANNUAL_MONTHS;
}

function monthStanding(
  positive: number,
  negative: number,
  start: number,
  end: number,
  now: number,
): MonthStanding {
  if (now < start) return "upcoming";
  const traded = positive + negative > 0;
  if (now < end) {
    if (!traded) return "in_progress";
    return meetsCountBar(positive, negative) ? "passing" : "failing";
  }
  if (!traded) return "missed";
  return meetsCountBar(positive, negative) ? "pass" : "fail";
}

export function buildPromotionBenchmark(
  rows: readonly MonthCountInput[],
  now: number,
): PromotionBenchmark {
  const byIndex = new Map<number, MonthCountInput>();
  for (const row of rows) {
    if (
      !Number.isInteger(row.periodIndex) ||
      row.periodIndex < 0 ||
      row.periodIndex > MAX_PERIOD_INDEX
    ) {
      throw new Error("Promotion benchmark month is outside the recorded horizon");
    }
    if (byIndex.has(row.periodIndex)) throw new Error("Promotion benchmark month is duplicated");
    assertCount(row.positive, "Positive count");
    assertCount(row.negative, "Negative count");
    if (
      row.periodStart !== undefined &&
      row.periodStart.slice(0, 10) !== monthStartIso(row.periodIndex)
    ) {
      throw new Error("Promotion benchmark month does not match the clock");
    }
    byIndex.set(row.periodIndex, row);
  }

  const months = horizonMonthCount(now, rows);
  const horizonEnd = monthStartMs(months);
  const monthly: MonthProgress[] = [];
  for (let index = 0; index < months; index++) {
    const row = byIndex.get(index);
    const positive = row?.positive ?? 0;
    const negative = row?.negative ?? 0;
    const start = monthStartMs(index);
    const end = start + MONTH_MS;
    const traded = positive + negative > 0;
    monthly.push({
      index,
      label: `M${index + 1}`,
      start: new Date(start).toISOString().slice(0, 10),
      end: new Date(end).toISOString().slice(0, 10),
      positive,
      negative,
      benchmarkPositive: (negative * 21) / 20,
      standing: monthStanding(positive, negative, start, end, now),
      metBar: traded ? meetsCountBar(positive, negative) : null,
    });
  }

  const weekly: WeekProgress[] = [];
  for (let index = 0; ; index++) {
    const start = PROMOTION_BENCHMARK_CLOCK_MS + index * WEEK_MS;
    if (start >= horizonEnd) break;
    const end = Math.min(start + WEEK_MS, horizonEnd);
    const overlapped = monthly.filter((month) => {
      const monthStart = monthStartMs(month.index);
      return start < monthStart + MONTH_MS && monthStart < end;
    });
    const unsplit = overlapped.some((month) => month.positive + month.negative > 0);
    weekly.push({
      index,
      label: `W${index + 1}`,
      start: new Date(start).toISOString().slice(0, 10),
      end: new Date(end).toISOString().slice(0, 10),
      positive: unsplit ? null : 0,
      negative: unsplit ? null : 0,
      countsKnown: !unsplit,
      standing: unsplit ? "unsplit" : now < start ? "upcoming" : "recorded",
    });
  }

  const annual: YearProgress[] = [];
  for (let index = 0; index < months / ANNUAL_MONTHS; index++) {
    const slice = monthly.slice(index * ANNUAL_MONTHS, (index + 1) * ANNUAL_MONTHS);
    const passed = slice.filter((month) => month.standing === "pass").length;
    const failed = slice.filter((month) => month.standing === "fail").length;
    const missed = slice.filter((month) => month.standing === "missed").length;
    const openPassing = slice.filter((month) => month.standing === "passing").length;
    const openFailing = slice.filter((month) => month.standing === "failing").length;
    const inProgress = slice.filter((month) => month.standing === "in_progress").length;
    const upcoming = slice.filter((month) => month.standing === "upcoming").length;
    const completed = passed + failed + missed;
    const review: ReviewPhase =
      completed < REVIEW_START_MONTHS
        ? "before_review"
        : completed < REVIEW_END_MONTHS
          ? "under_review"
          : "closed";
    annual.push({
      index,
      label: `Y${index + 1}`,
      start: slice[0]!.start,
      end: slice[slice.length - 1]!.end,
      positive: slice.reduce((sum, month) => sum + month.positive, 0),
      negative: slice.reduce((sum, month) => sum + month.negative, 0),
      benchmarkPositive: slice.reduce((sum, month) => sum + month.benchmarkPositive, 0),
      passed,
      failed,
      missed,
      openPassing,
      openFailing,
      inProgress,
      upcoming,
      completed,
      review,
      benchmarkMet:
        completed >= REVIEW_START_MONTHS && failed === 0 && openFailing === 0 && passed >= 1,
      automaticFail: failed > 0,
    });
  }

  return {
    clock: PROMOTION_BENCHMARK_CLOCK_ISO,
    setBy: BENCHMARK_SET_BY,
    liaison: LIAISON_TITLE,
    promotionTitle: PROMOTION_TITLE,
    rule: BENCHMARK_RULE,
    tradesRecorded: monthly.reduce((sum, month) => sum + month.positive + month.negative, 0),
    weekly,
    monthly,
    annual,
  };
}
