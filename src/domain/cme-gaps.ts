/**
 * CME Bitcoin futures gaps. Crypto futures trade 24/7 from 2026-05-29, so a
 * session break after that date does not open a new gap. Fill status comes
 * from later candles. A gap is a magnet, never a gate.
 */

export const CME_CRYPTO_247_MS = Date.parse("2026-05-29T00:00:00.000Z");
/** Friday close to Sunday open is longer than a normal daily pause. */
export const CME_WEEKEND_BREAK_MS = 36 * 60 * 60 * 1000;

export interface SessionCandle {
  readonly time: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
}

export type GapFill = "unfilled" | "partial" | "filled";

export interface CmeGap {
  readonly id: string;
  readonly low: number;
  readonly high: number;
  readonly openDate: string;
  readonly fill: GapFill;
}

export interface NearestGaps {
  readonly inside: CmeGap | null;
  readonly above: CmeGap | null;
  readonly below: CmeGap | null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Yahoo chart `BTC=F` daily candles. Null when the payload is not that shape. */
export function parseYahooDaily(payload: unknown): SessionCandle[] | null {
  const chart = asRecord(asRecord(payload)?.["chart"]);
  const result = chart?.["result"];
  const row = asRecord(Array.isArray(result) ? result[0] : null);
  const times = row?.["timestamp"];
  const quoteList = asRecord(row?.["indicators"])?.["quote"];
  const bars = asRecord(Array.isArray(quoteList) ? quoteList[0] : null);
  if (!bars || !Array.isArray(times)) return null;
  const open = bars["open"];
  const high = bars["high"];
  const low = bars["low"];
  const close = bars["close"];
  if (!Array.isArray(open) || !Array.isArray(high) || !Array.isArray(low) || !Array.isArray(close)) return null;
  const out: SessionCandle[] = [];
  for (let i = 0; i < times.length; i++) {
    const time = Number(times[i]);
    const candle = {
      time,
      open: Number(open[i]),
      high: Number(high[i]),
      low: Number(low[i]),
      close: Number(close[i]),
    };
    if ([candle.time, candle.open, candle.high, candle.low, candle.close].every((n) => Number.isFinite(n) && n > 0) && candle.high >= candle.low) {
      out.push(candle);
    }
  }
  return out.length ? out : null;
}

function fillOf(low: number, high: number, later: readonly { high: number; low: number }[]): GapFill {
  let entered = false;
  let touchedLow = false;
  let touchedHigh = false;
  for (const bar of later) {
    if (bar.low <= low) touchedLow = true;
    if (bar.high >= high) touchedHigh = true;
    if (bar.low < high && bar.high > low) entered = true;
  }
  if (touchedLow && touchedHigh) return "filled";
  return entered ? "partial" : "unfilled";
}

/**
 * Weekend gaps whose reopen is before CME crypto went 24/7. The zone is the
 * space between the prior close and the next open. Later candles, and an
 * optional spot print, decide the fill.
 */
export function cmeGaps(
  candles: readonly SessionCandle[],
  spot?: { readonly high: number; readonly low: number } | null,
): CmeGap[] {
  const sorted = [...candles].filter((c) => c.high >= c.low && c.open > 0).sort((a, b) => a.time - b.time);
  const gaps: CmeGap[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const prev = sorted[i - 1]!;
    const next = sorted[i]!;
    if (next.time - prev.time < CME_WEEKEND_BREAK_MS) continue;
    if (next.time >= CME_CRYPTO_247_MS) continue;
    if (next.open === prev.close) continue;
    const low = Math.min(prev.close, next.open);
    const high = Math.max(prev.close, next.open);
    if (!(high > low)) continue;
    const later = sorted.slice(i).map((bar) => ({ high: bar.high, low: bar.low }));
    if (spot && spot.high >= spot.low) later.push(spot);
    const openDate = new Date(next.time).toISOString();
    gaps.push({
      id: `cme:${openDate}:${low}:${high}`,
      low,
      high,
      openDate,
      fill: fillOf(low, high, later),
    });
  }
  return gaps;
}

function openGaps(gaps: readonly CmeGap[]): CmeGap[] {
  return gaps.filter((gap) => gap.fill !== "filled");
}

/** Nearest open gap strictly above, strictly below, and the one price is inside. */
export function nearestGaps(price: number | null, gaps: readonly CmeGap[]): NearestGaps {
  if (price === null || !(price > 0)) return { inside: null, above: null, below: null };
  const open = openGaps(gaps);
  const inside = open.find((gap) => price > gap.low && price < gap.high) ?? null;
  const above = open
    .filter((gap) => gap.low >= price)
    .sort((a, b) => a.low - b.low)[0] ?? null;
  const below = open
    .filter((gap) => gap.high <= price)
    .sort((a, b) => b.high - a.high)[0] ?? null;
  return { inside, above, below };
}

/** Log-return correlation. Null until both series have 20 overlapping closes. */
export function returnCorrelation(left: readonly number[], right: readonly number[]): number | null {
  const n = Math.min(left.length, right.length);
  if (n < 21) return null;
  const a = left.slice(-n);
  const b = right.slice(-n);
  const ra: number[] = [];
  const rb: number[] = [];
  for (let i = 1; i < n; i++) {
    const x = a[i - 1]!;
    const y = b[i - 1]!;
    if (!(x > 0) || !(y > 0) || !(a[i]! > 0) || !(b[i]! > 0)) return null;
    ra.push(Math.log(a[i]! / x));
    rb.push(Math.log(b[i]! / y));
  }
  const mean = (xs: readonly number[]) => xs.reduce((s, v) => s + v, 0) / xs.length;
  const ma = mean(ra);
  const mb = mean(rb);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < ra.length; i++) {
    const xa = ra[i]! - ma;
    const xb = rb[i]! - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da === 0 || db === 0) return null;
  return num / Math.sqrt(da * db);
}

/** BTC always. Another pair only when its closes move with BTC (correlation at least 0.5). */
export function btcMagnet(asset: string, correlation: number | null): boolean {
  return asset === "BTC" || (correlation !== null && correlation >= 0.5);
}
