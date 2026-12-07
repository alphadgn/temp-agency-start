/**
 * CME Bitcoin futures gaps. Pure. CME crypto futures trade 24/7 from
 * 2026-05-29, so weekend gaps are only opened before that instant.
 * A gap is a confluence magnet, never a gate.
 */

export const CME_CRYPTO_247_MS = Date.parse("2026-05-29T00:00:00.000Z");

export interface CmeCandle {
  readonly t: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

export type CmeGapStatus = "unfilled" | "partially_filled" | "filled";

export interface CmeGap {
  readonly openDate: string;
  readonly low: number;
  readonly high: number;
  /** Friday close that the gap has to trade back to. */
  readonly far: number;
  readonly status: CmeGapStatus;
  readonly filledAt: string | null;
}

export interface NearestCmeGaps {
  readonly above: CmeGap | null;
  readonly below: CmeGap | null;
  readonly inside: CmeGap | null;
}

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function valid(c: CmeCandle): boolean {
  return Number.isFinite(c.t) && c.open > 0 && c.close > 0 && c.high >= Math.max(c.open, c.close) && c.low > 0 && c.low <= Math.min(c.open, c.close);
}

/** Friday (or Saturday) session, then a 36–80 hour hole, opening before 24/7 trading. */
export function isCmeWeekendGap(prev: CmeCandle, next: CmeCandle): boolean {
  if (next.t >= CME_CRYPTO_247_MS) return false;
  const hours = (next.t - prev.t) / 3_600_000;
  if (hours < 36 || hours > 80) return false;
  const weekday = new Date(prev.t).getUTCDay();
  return weekday === 5 || weekday === 6;
}

function fillOf(low: number, high: number, far: number, later: readonly CmeCandle[]): { status: CmeGapStatus; filledAt: string | null } {
  let entered = false;
  for (const candle of later) {
    const intoGap = candle.low < high && candle.high > low;
    if (intoGap) entered = true;
    const reachedFar = candle.low <= far && candle.high >= far;
    if (reachedFar) return { status: "filled", filledAt: day(candle.t) };
  }
  return entered ? { status: "partially_filled", filledAt: null } : { status: "unfilled", filledAt: null };
}

/** Weekend gaps still open or already filled, oldest first. The Sunday open itself is not a fill. */
export function cmeGapsFromCandles(candles: readonly CmeCandle[]): CmeGap[] {
  const sorted = candles.filter(valid).sort((a, b) => a.t - b.t);
  const gaps: CmeGap[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const prev = sorted[i]!;
    const next = sorted[i + 1]!;
    if (!isCmeWeekendGap(prev, next)) continue;
    const low = Math.min(prev.close, next.open);
    const high = Math.max(prev.close, next.open);
    if (!(high > low)) continue;
    const far = prev.close;
    const fill = fillOf(low, high, far, sorted.slice(i + 1));
    gaps.push({ openDate: day(next.t), low, high, far, ...fill });
  }
  return gaps;
}

export function openCmeGaps(gaps: readonly CmeGap[]): CmeGap[] {
  return gaps.filter((gap) => gap.status !== "filled");
}

/** Nearest open gap above, below, and the one price is inside. Price is a BTC price. */
export function nearestCmeGaps(gaps: readonly CmeGap[], price: number | null): NearestCmeGaps {
  const empty = { above: null, below: null, inside: null };
  if (price === null || !(price > 0)) return empty;
  let above: CmeGap | null = null;
  let below: CmeGap | null = null;
  let inside: CmeGap | null = null;
  for (const gap of openCmeGaps(gaps)) {
    if (price >= gap.low && price <= gap.high) {
      inside = gap;
      continue;
    }
    if (gap.low > price && (above === null || gap.low < above.low)) above = gap;
    if (gap.high < price && (below === null || gap.high > below.high)) below = gap;
  }
  return { above, below, inside };
}

/** Yahoo chart v8 `BTC=F` daily bars. Null when the payload is not that shape. */
export function parseYahooDailyCandles(payload: unknown): CmeCandle[] | null {
  if (!payload || typeof payload !== "object") return null;
  const chart = (payload as { chart?: { result?: unknown[] } }).chart;
  const result = chart?.result?.[0];
  if (!result || typeof result !== "object") return null;
  const row = result as { timestamp?: unknown; indicators?: { quote?: unknown[] } };
  const times = row.timestamp;
  const quote = row.indicators?.quote?.[0];
  if (!Array.isArray(times) || !quote || typeof quote !== "object") return null;
  const q = quote as { open?: unknown; high?: unknown; low?: unknown; close?: unknown };
  if (!Array.isArray(q.open) || !Array.isArray(q.high) || !Array.isArray(q.low) || !Array.isArray(q.close)) return null;
  const candles: CmeCandle[] = [];
  for (let i = 0; i < times.length; i++) {
    const t = Number(times[i]) * 1000;
    const candle = { t, open: Number(q.open[i]), high: Number(q.high[i]), low: Number(q.low[i]), close: Number(q.close[i]) };
    if (valid(candle)) candles.push(candle);
  }
  return candles.length > 0 ? candles : null;
}
