/**
 * Order flow from Kraken public Trades. Each trade row carries the aggressor
 * side ("b" = a buyer lifted the offer, "s" = a seller hit the bid), so buy
 * and sell notional per completed 1-minute bar is measured, never inferred.
 * Pure: no I/O, no clock. An OHLCV candle has no aggressor data, so every
 * flow function returns null (unavailable) for it rather than a guess.
 */

export interface SidedTrade {
  readonly price: number;
  readonly volume: number;
  readonly timeMs: number;
  readonly side: "b" | "s";
  /** Kraken's per-pair trade id: increasing, so a re-read page never counts a trade twice. */
  readonly tradeId: number;
}

export interface FlowBar {
  /** Open time, epoch ms, on a UTC minute boundary. */
  readonly t: number;
  readonly o: number;
  readonly h: number;
  readonly l: number;
  readonly c: number;
  /** Quote notional of aggressive buys / sells. Absent = no aggressor data for this bar. */
  readonly buyNotional?: number;
  readonly sellNotional?: number;
  readonly buyVolume?: number;
  readonly sellVolume?: number;
  readonly trades?: number;
  /** Highest trade id folded into this bar. */
  readonly lastTradeId?: number;
  /** Notional of trades above the p95 trade notional of their 1,000-trade page. Absent = not measured. */
  readonly largeNotional?: number;
}

export const MINUTE_MS = 60_000;

/** Kraken Trades rows: [price, volume, time (s), side b/s, type, misc, trade id]. Rows without a side are dropped. */
export function parseSidedTrades(rows: unknown): SidedTrade[] {
  if (!Array.isArray(rows)) return [];
  const out: SidedTrade[] = [];
  for (const r of rows) {
    if (!Array.isArray(r)) continue;
    const price = Number(r[0]);
    const volume = Number(r[1]);
    const timeMs = Math.round(Number(r[2]) * 1000);
    const side = r[3];
    const tradeId = Number(r[6]);
    if (!(price > 0) || !(volume > 0) || !Number.isFinite(timeMs)) continue;
    if (side !== "b" && side !== "s") continue;
    if (!Number.isFinite(tradeId) || tradeId <= 0) continue;
    out.push({ price, volume, timeMs, side, tradeId });
  }
  return out;
}

/** The 95th-percentile trade notional of a page of trades (nearest rank). Null for an empty page. */
export function p95Notional(trades: readonly SidedTrade[]): number | null {
  if (trades.length === 0) return null;
  const xs = trades.map((t) => t.price * t.volume).sort((a, b) => a - b);
  return xs[Math.min(xs.length - 1, Math.ceil(0.95 * xs.length) - 1)]!;
}

/** Bucket trades into 1-minute bars, oldest first. With `largeMin`, notional above it is also summed as large prints. */
export function aggregateFlowBars(trades: readonly SidedTrade[], largeMin?: number | null): FlowBar[] {
  const measured = largeMin !== undefined && largeMin !== null && Number.isFinite(largeMin);
  const by = new Map<number, { t: number; o: number; h: number; l: number; c: number; bn: number; sn: number; bv: number; sv: number; n: number; firstMs: number; lastMs: number; id: number; ln: number }>();
  for (const tr of [...trades].sort((a, b) => a.timeMs - b.timeMs)) {
    const t = Math.floor(tr.timeMs / MINUTE_MS) * MINUTE_MS;
    const notional = tr.price * tr.volume;
    const large = measured && notional > (largeMin as number) ? notional : 0;
    const b = by.get(t);
    if (!b) {
      by.set(t, {
        t, o: tr.price, h: tr.price, l: tr.price, c: tr.price,
        bn: tr.side === "b" ? notional : 0, sn: tr.side === "s" ? notional : 0,
        bv: tr.side === "b" ? tr.volume : 0, sv: tr.side === "s" ? tr.volume : 0,
        n: 1, firstMs: tr.timeMs, lastMs: tr.timeMs, id: tr.tradeId, ln: large,
      });
      continue;
    }
    b.ln += large;
    b.h = Math.max(b.h, tr.price);
    b.l = Math.min(b.l, tr.price);
    b.c = tr.price;
    b.lastMs = tr.timeMs;
    if (tr.side === "b") { b.bn += notional; b.bv += tr.volume; } else { b.sn += notional; b.sv += tr.volume; }
    b.n += 1;
    b.id = Math.max(b.id, tr.tradeId);
  }
  return [...by.values()].sort((a, b) => a.t - b.t).map((b) => ({
    t: b.t, o: b.o, h: b.h, l: b.l, c: b.c, buyNotional: b.bn, sellNotional: b.sn, buyVolume: b.bv, sellVolume: b.sv, trades: b.n, lastTradeId: b.id,
    ...(measured ? { largeNotional: b.ln } : {}),
  }));
}

/** Merge a later partial view of the same minute into a stored one (a minute can span two Trades pages). */
export function mergeFlowBar(a: FlowBar, b: FlowBar): FlowBar {
  if (a.t !== b.t) throw new Error("bars of different minutes");
  return {
    t: a.t, o: a.o, h: Math.max(a.h, b.h), l: Math.min(a.l, b.l), c: b.c,
    buyNotional: (a.buyNotional ?? 0) + (b.buyNotional ?? 0),
    sellNotional: (a.sellNotional ?? 0) + (b.sellNotional ?? 0),
    buyVolume: (a.buyVolume ?? 0) + (b.buyVolume ?? 0),
    sellVolume: (a.sellVolume ?? 0) + (b.sellVolume ?? 0),
    trades: (a.trades ?? 0) + (b.trades ?? 0),
    lastTradeId: Math.max(a.lastTradeId ?? 0, b.lastTradeId ?? 0),
    // Large prints are known only if both parts measured them.
    ...(a.largeNotional !== undefined && b.largeNotional !== undefined ? { largeNotional: a.largeNotional + b.largeNotional } : {}),
  };
}

/**
 * Fold a page of trades into stored bars. Only trades with an id above the
 * bar's stored lastTradeId count, so re-reading a page (a retry, or two
 * workers) never counts a trade twice. Returns the bars that changed.
 */
export function foldTradesIntoBars(stored: ReadonlyMap<number, FlowBar>, trades: readonly SidedTrade[], largeMin?: number | null): FlowBar[] {
  const fresh = trades.filter((t) => {
    const b = stored.get(Math.floor(t.timeMs / MINUTE_MS) * MINUTE_MS);
    return !b || t.tradeId > (b.lastTradeId ?? 0);
  });
  return aggregateFlowBars(fresh, largeMin).map((nb) => {
    const old = stored.get(nb.t);
    return old ? mergeFlowBar(old, nb) : nb;
  });
}

/**
 * Minutes with no trade become flat bars at the last close with zero
 * notional: the price did not move and no one traded. Their flow F is
 * unavailable (zero denominator), never 0.
 */
export function fillGaps(bars: readonly FlowBar[]): FlowBar[] {
  const out: FlowBar[] = [];
  for (const b of bars) {
    const prev = out.at(-1);
    if (prev) {
      for (let t = prev.t + MINUTE_MS; t < b.t; t += MINUTE_MS) {
        out.push({ t, o: prev.c, h: prev.c, l: prev.c, c: prev.c, buyNotional: 0, sellNotional: 0, buyVolume: 0, sellVolume: 0, trades: 0 });
      }
    }
    out.push(b);
  }
  return out;
}

/** A bar is complete once trades past its end have been read: the cursor time is at or after the bar's close. */
export function completedBars(bars: readonly FlowBar[], cursorMs: number): FlowBar[] {
  return bars.filter((b) => b.t + MINUTE_MS <= cursorMs);
}

/**
 * Wilder ATR. True range of the first bar is high − low; ATR(n) is seeded
 * with the mean of the first n true ranges and smoothed as
 * (prev × (n − 1) + TR) / n. Index i is the ATR through bar i, null until seeded.
 */
export function atrWilderSeries(bars: readonly { h: number; l: number; c: number }[], period: number): (number | null)[] {
  const out: (number | null)[] = [];
  const trs: number[] = [];
  let atr: number | null = null;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i]!;
    const prevC = i > 0 ? bars[i - 1]!.c : null;
    const tr = prevC === null ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - prevC), Math.abs(b.l - prevC));
    trs.push(tr);
    if (atr === null) {
      if (trs.length === period) atr = trs.reduce((s, x) => s + x, 0) / period;
    } else {
      atr = (atr * (period - 1) + tr) / period;
    }
    out.push(atr);
  }
  return out;
}

export function atrWilder(bars: readonly { h: number; l: number; c: number }[], period: number): number | null {
  return atrWilderSeries(bars, period).at(-1) ?? null;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

/** F = (buy − sell) / (buy + sell) notional. No aggressor data or a zero denominator = unavailable (null). */
export function flowImbalance(bar: FlowBar | { readonly buyNotional?: unknown; readonly sellNotional?: unknown }): number | null {
  const b = (bar as FlowBar).buyNotional;
  const s = (bar as FlowBar).sellNotional;
  if (!isNum(b) || !isNum(s)) return null;
  const d = b + s;
  if (!(d > 0)) return null;
  return (b - s) / d;
}

function notionalOf(bar: FlowBar): number | null {
  if (!isNum(bar.buyNotional) || !isNum(bar.sellNotional)) return null;
  return bar.buyNotional + bar.sellNotional;
}

/** RV = the last bar's notional ÷ mean notional of the `lookback` bars before it. Denominator ≤ 0 or missing flow = unavailable. */
export function relativeVolume(bars: readonly FlowBar[], lookback = 20): number | null {
  if (bars.length < lookback + 1) return null;
  const last = notionalOf(bars.at(-1)!);
  if (last === null) return null;
  const prev = bars.slice(-(lookback + 1), -1).map(notionalOf);
  if (prev.some((x) => x === null)) return null;
  const mean = (prev as number[]).reduce((s, x) => s + x, 0) / lookback;
  if (!(mean > 0)) return null;
  return last / mean;
}

/** Spread in basis points of the mid. null when the quote is unusable. */
export function spreadBps(bid: number | null, ask: number | null): number | null {
  if (bid === null || ask === null || !(bid > 0) || !(ask >= bid)) return null;
  const mid = (bid + ask) / 2;
  return ((ask - bid) / mid) * 10_000;
}
