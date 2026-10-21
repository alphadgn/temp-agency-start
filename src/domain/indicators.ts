/**
 * Chart indicators for the Perfect Pullback strategy. Pure: no I/O, no clock.
 * Candles are oldest first. Every function returns null rather than a guess
 * when there is not enough data.
 */

export interface Candle {
  /** Open time, epoch ms. */
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  /** Base volume. */
  readonly v: number;
}

/** Exponential moving average of closes. Index i is the EMA through candle i; null until seeded. */
export function emaSeries(closes: readonly number[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  if (period < 1) return closes.map(() => null);
  const k = 2 / (period + 1);
  let prev: number | null = null;
  let seed = 0;
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i]!;
    if (prev === null) {
      seed += c;
      if (i === period - 1) {
        prev = seed / period;
        out.push(prev);
      } else out.push(null);
      continue;
    }
    prev = c * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

export function ema(closes: readonly number[], period: number): number | null {
  return emaSeries(closes, period).at(-1) ?? null;
}

export function sma(values: readonly number[], period: number): number | null {
  if (values.length < period || period < 1) return null;
  const slice = values.slice(-period);
  return slice.reduce((s, v) => s + v, 0) / period;
}

/**
 * Wilder's RSI over `period` price changes (14 by default), on closes oldest
 * first. Null until there are period + 1 closes: a short series is not read.
 * 0 = every move down, 100 = every move up, 50 = flat.
 */
export function rsi(closes: readonly number[], period = 14): number | null {
  if (period < 1 || closes.length < period + 1) return null;
  if (closes.some((c) => !Number.isFinite(c))) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = closes[i]! - closes[i - 1]!;
    if (d > 0) gain += d;
    else loss -= d;
  }
  let avgGain = gain / period;
  let avgLoss = loss / period;
  for (let i = period + 1; i < closes.length; i++) {
    const d = closes[i]! - closes[i - 1]!;
    avgGain = (avgGain * (period - 1) + Math.max(d, 0)) / period;
    avgLoss = (avgLoss * (period - 1) + Math.max(-d, 0)) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

export function utcDayStart(ms: number): number {
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

/** Session VWAP over the UTC day of the last candle: sum(typical price x volume) / sum(volume). */
export function sessionVwap(candles: readonly Candle[]): number | null {
  const last = candles.at(-1);
  if (!last) return null;
  const start = utcDayStart(last.t);
  let pv = 0;
  let vol = 0;
  for (const c of candles) {
    if (c.t < start) continue;
    pv += ((c.h + c.l + c.c) / 3) * c.v;
    vol += c.v;
  }
  return vol > 0 ? pv / vol : null;
}

export interface Swing {
  readonly index: number;
  readonly price: number;
}

/** Fractal swing points: a high (low) higher (lower) than `span` candles either side. */
export function swings(candles: readonly Candle[], span = 2): { highs: Swing[]; lows: Swing[] } {
  const highs: Swing[] = [];
  const lows: Swing[] = [];
  for (let i = span; i < candles.length - span; i++) {
    const c = candles[i]!;
    let isHigh = true;
    let isLow = true;
    for (let j = i - span; j <= i + span; j++) {
      if (j === i) continue;
      const o = candles[j]!;
      if (o.h >= c.h) isHigh = false;
      if (o.l <= c.l) isLow = false;
    }
    if (isHigh) highs.push({ index: i, price: c.h });
    if (isLow) lows.push({ index: i, price: c.l });
  }
  return { highs, lows };
}

/** The last two swing highs and lows are both rising. */
export function higherHighsHigherLows(candles: readonly Candle[], span = 2): { ok: boolean; detail: string } {
  const { highs, lows } = swings(candles, span);
  if (highs.length < 2 || lows.length < 2) return { ok: false, detail: "not enough swings to read structure" };
  const [h1, h2] = highs.slice(-2) as [Swing, Swing];
  const [l1, l2] = lows.slice(-2) as [Swing, Swing];
  const ok = h2.price > h1.price && l2.price > l1.price;
  return { ok, detail: `highs ${fmt(h1.price)}→${fmt(h2.price)}, lows ${fmt(l1.price)}→${fmt(l2.price)}` };
}

const fmt = (n: number) => (n >= 100 ? n.toFixed(2) : n.toPrecision(5));

/** Round-number step for a price: $1,000 on bitcoin, $100 on ether, $10 on sol. */
export function roundStep(price: number): number {
  if (price >= 20_000) return 1000;
  if (price >= 1_000) return 100;
  if (price >= 100) return 10;
  if (price >= 10) return 1;
  return 0.1;
}

export interface ResistanceInputs {
  readonly entry: number;
  readonly intraday: readonly Candle[];
  /** Daily candles, oldest first; the last is today. */
  readonly daily: readonly Candle[];
}

export interface Resistance {
  readonly price: number;
  readonly source: string;
}

/** Every resistance level above the entry, nearest first. */
export function resistanceLadder(r: ResistanceInputs): Resistance[] {
  const out: Resistance[] = [];
  const add = (price: number | null | undefined, source: string) => {
    if (price !== null && price !== undefined && Number.isFinite(price) && price > r.entry) out.push({ price, source });
  };
  for (const s of swings(r.intraday).highs) add(s.price, "prior swing high");
  const today = r.daily.at(-1);
  const lastT = r.intraday.at(-1)?.t;
  if (lastT !== undefined) {
    const start = utcDayStart(lastT);
    const dayHigh = Math.max(...r.intraday.filter((c) => c.t >= start).map((c) => c.h));
    add(Number.isFinite(dayHigh) ? dayHigh : null, "high of day");
  } else if (today) add(today.h, "high of day");
  add(r.daily.at(-2)?.h, "prior session high");
  add(sma(r.daily.map((d) => d.c), 20), "daily 20 MA");
  const step = roundStep(r.entry);
  add(Math.ceil((r.entry + 1e-9) / step) * step, "round number");
  return out.sort((a, b) => a.price - b.price);
}

/** "Tries to break lower beneath the 9 but gets bought back up." */
export function isWickRetest(c: Candle, ema9: number): boolean {
  return c.l < ema9 && c.c > ema9;
}

/**
 * Volume dries up on the pullback and returns on the trigger: the average of
 * the `lookback` candles before the trigger is below the average of the
 * `lookback` before them, and the trigger's volume is above the pullback average.
 */
export function volumeDryUpAndReturn(candles: readonly Candle[], lookback = 3): { ok: boolean; detail: string } {
  if (candles.length < lookback * 2 + 1) return { ok: false, detail: "not enough candles to read volume" };
  const trigger = candles.at(-1)!;
  const pull = candles.slice(-1 - lookback, -1);
  const prior = candles.slice(-1 - lookback * 2, -1 - lookback);
  const avg = (xs: readonly Candle[]) => xs.reduce((s, c) => s + c.v, 0) / xs.length;
  const pullAvg = avg(pull);
  const priorAvg = avg(prior);
  const ok = pullAvg < priorAvg && trigger.v > pullAvg;
  return { ok, detail: `pullback vol ${pullAvg.toFixed(2)} vs prior ${priorAvg.toFixed(2)}, trigger ${trigger.v.toFixed(2)}` };
}

/** A large topping tail on above-average volume. */
export function isToppingTail(c: Candle, avgVolume: number | null, wickRatio: number): boolean {
  const range = c.h - c.l;
  if (!(range > 0)) return false;
  const body = Math.abs(c.c - c.o);
  const upper = c.h - Math.max(c.o, c.c);
  const bodyOk = body === 0 ? upper > 0 : upper >= wickRatio * body;
  return bodyOk && upper >= 0.5 * range && avgVolume !== null && c.v > avgVolume;
}

export function averageVolume(candles: readonly Candle[], period = 20): number | null {
  return sma(candles.map((c) => c.v), Math.min(period, candles.length));
}
