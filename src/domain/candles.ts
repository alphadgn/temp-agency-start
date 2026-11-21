import type { Candle } from "./indicators";

/**
 * The historical price store's pure parts: parsing Kraken's public OHLC and
 * Trades rows, deciding when the store is fresh enough to read instead of a
 * live fetch, and building one candle from a run of trades (to extend 1h and
 * 1d history further back than OHLC's ~720 candles). No I/O, no clock read.
 */

export const CANDLE_INTERVALS = [1, 5, 15, 60, 240, 1440] as const;
export type CandleInterval = (typeof CANDLE_INTERVALS)[number];

/** Pairs kept in the store: the USDC pairs, the USD pairs as a fallback. */
export const STORE_PAIRS = ["XBT/USDC", "ETH/USDC", "SOL/USDC"] as const;
export const STORE_FALLBACK_PAIRS: Readonly<Record<string, string>> = {
  "XBT/USDC": "XBT/USD",
  "ETH/USDC": "ETH/USD",
  "SOL/USDC": "SOL/USD",
};

/** Intervals extended back from the Trades history. */
export const TRADES_EXTENDED: readonly CandleInterval[] = [60, 1440];

/**
 * One row per open time. Postgres rejects an upsert that names the same
 * conflict key twice in one statement ("cannot affect row a second time").
 * The later row wins: a forming candle's last update in the batch is kept.
 */
export function dedupeCandlesByOpenTime<T extends { readonly t: number }>(candles: readonly T[]): T[] {
  const byOpen = new Map<number, T>();
  for (const candle of candles) byOpen.set(candle.t, candle);
  return [...byOpen.values()];
}

export function isCandleInterval(n: number): n is CandleInterval {
  return (CANDLE_INTERVALS as readonly number[]).includes(n);
}

export interface StoredCandle extends Candle {
  readonly vwap: number | null;
  readonly trades: number | null;
}

/** Kraken OHLC rows: [time, open, high, low, close, vwap, volume, count]. Bad rows are dropped, never patched. */
export function parseKrakenOhlc(series: unknown): StoredCandle[] {
  if (!Array.isArray(series)) return [];
  const out: StoredCandle[] = [];
  for (const bar of series) {
    if (!Array.isArray(bar)) continue;
    const b = bar as unknown[];
    const c = { t: Number(b[0]) * 1000, o: Number(b[1]), h: Number(b[2]), l: Number(b[3]), c: Number(b[4]), v: Number(b[6]) };
    if (![c.t, c.o, c.h, c.l, c.c, c.v].every(Number.isFinite) || !(c.c > 0)) continue;
    const vwap = Number(b[5]);
    const trades = Number(b[7]);
    out.push({ ...c, vwap: Number.isFinite(vwap) && vwap > 0 ? vwap : null, trades: Number.isInteger(trades) ? trades : null });
  }
  return out;
}

export interface Trade {
  readonly price: number;
  readonly volume: number;
  readonly timeMs: number;
}

/** Kraken Trades rows: [price, volume, time, side, type, misc, trade_id]. */
export function parseKrakenTrades(rows: unknown): Trade[] {
  if (!Array.isArray(rows)) return [];
  const out: Trade[] = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const price = Number(r[0]);
    const volume = Number(r[1]);
    const timeMs = Number(r[2]) * 1000;
    if (price > 0 && volume > 0 && Number.isFinite(timeMs)) out.push({ price, volume, timeMs });
  }
  return out;
}

/**
 * The store is read instead of a live fetch only when it is current: the
 * newest candle opened within two intervals (plus two minutes of cron slack),
 * and the newest CLOSED candle was last written after it closed, so a reader
 * deciding on closed candles never sees a half-formed one.
 */
export function storeIsFresh(
  newest: { openMs: number; updatedMs: number } | null,
  lastClosed: { openMs: number; updatedMs: number } | null,
  intervalMinutes: number,
  now: number,
): boolean {
  if (!newest) return false;
  const ms = intervalMinutes * 60_000;
  if (now - newest.openMs > 2 * ms + 120_000) return false;
  if (lastClosed && lastClosed.updatedMs < lastClosed.openMs + ms) return false;
  return true;
}

/** How often the per-minute cron refreshes each interval, in minutes. */
export function syncCadenceMinutes(intervalMinutes: number): number {
  if (intervalMinutes <= 5) return 1;
  if (intervalMinutes <= 60) return 5;
  return 15;
}

export function syncDue(intervalMinutes: number, now: number): boolean {
  return Math.floor(now / 60_000) % syncCadenceMinutes(intervalMinutes) === 0;
}

/* -------------------------------------------- extending back from Trades */

export interface BackfillState {
  /** Start of the period being built, ms. */
  readonly periodStart: number;
  /** Next `since` for Kraken's Trades: seconds at first, then its `last` id. */
  readonly cursor: string;
  readonly o: number | null;
  readonly h: number | null;
  readonly l: number | null;
  readonly c: number | null;
  readonly v: number;
  /** Sum of price x volume, for the period VWAP. */
  readonly pv: number;
  readonly trades: number;
  readonly emptyPeriods: number;
  readonly exhausted: boolean;
}

/** Empty periods in a row before the pair is taken to predate its listing. */
export function maxEmptyPeriods(intervalMinutes: number): number {
  return intervalMinutes >= 1440 ? 7 : 72;
}

/** The first state: the period just before the oldest stored candle. */
export function startBackfill(oldestOpenMs: number, intervalMinutes: number): BackfillState {
  const periodStart = oldestOpenMs - intervalMinutes * 60_000;
  return { periodStart, cursor: String(Math.floor(periodStart / 1000)), o: null, h: null, l: null, c: null, v: 0, pv: 0, trades: 0, emptyPeriods: 0, exhausted: false };
}

/**
 * Fold one page of trades into the period. When the page reaches past the
 * period's end (or Kraken has nothing after the cursor), the period is done:
 * it yields a candle when it had trades, and the state steps one period
 * further back. Otherwise the cursor moves to Kraken's `last`.
 */
export function applyTradesPage(
  state: BackfillState,
  trades: readonly Trade[],
  last: string,
  intervalMinutes: number,
): { state: BackfillState; candle: StoredCandle | null } {
  if (state.exhausted) return { state, candle: null };
  const ms = intervalMinutes * 60_000;
  const end = state.periodStart + ms;
  let { o, h, l, c, v, pv, trades: n } = state;
  let done = trades.length === 0;
  for (const t of trades) {
    if (t.timeMs < state.periodStart) continue;
    if (t.timeMs >= end) {
      done = true;
      break;
    }
    if (o === null) o = t.price;
    h = h === null ? t.price : Math.max(h, t.price);
    l = l === null ? t.price : Math.min(l, t.price);
    c = t.price;
    v += t.volume;
    pv += t.price * t.volume;
    n += 1;
  }
  if (!done) return { state: { ...state, cursor: last, o, h, l, c, v, pv, trades: n }, candle: null };
  const candle: StoredCandle | null =
    n > 0 && o !== null && h !== null && l !== null && c !== null
      ? { t: state.periodStart, o, h, l, c, v, vwap: v > 0 ? pv / v : null, trades: n }
      : null;
  const emptyPeriods = candle ? 0 : state.emptyPeriods + 1;
  const next = state.periodStart - ms;
  return {
    state: {
      periodStart: next,
      cursor: String(Math.floor(next / 1000)),
      o: null, h: null, l: null, c: null, v: 0, pv: 0, trades: 0,
      emptyPeriods,
      exhausted: emptyPeriods >= maxEmptyPeriods(intervalMinutes),
    },
    candle,
  };
}

export interface Coverage {
  readonly pair: string;
  readonly candles: number;
  readonly since: string | null;
}

/** "price history: 4,320 candles since 2 Nov 2024" */
export function coverageLine(c: Coverage | undefined): string {
  if (!c || c.candles === 0 || !c.since) return "price history: none stored yet";
  const d = new Date(c.since);
  const date = d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return `price history: ${c.candles.toLocaleString("en-US")} candles since ${date}`;
}
