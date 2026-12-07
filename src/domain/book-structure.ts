/**
 * Order-book structure from Kraken Depth snapshots. Pure.
 * The 0.15% spread gate and the $25k thin-book check stay where they are.
 * These figures are added beside them. A spoof flag never places or cancels.
 */

export interface BookLevel {
  readonly price: number;
  readonly qty: number;
}

export interface DepthImbalance {
  readonly bandPct: number;
  readonly value: number | null;
  readonly bidQuote: number | null;
  readonly askQuote: number | null;
}

export interface WalkFill {
  readonly side: "buy" | "sell";
  readonly quoteUsd: number;
  readonly avgPrice: number | null;
  /** Percent of mid. Positive means the buy pays above mid (or the sell receives below). */
  readonly slippagePct: number | null;
  readonly filledQuote: number;
  readonly complete: boolean;
}

export interface RestingWall {
  readonly side: "bid" | "ask";
  readonly price: number;
  readonly quoteUsd: number;
  readonly snapshots: number;
  readonly persistent: boolean;
}

export interface SpoofWall {
  readonly side: "bid" | "ask";
  readonly price: number;
  readonly quoteUsd: number;
  readonly seenAt: number;
  readonly goneAt: number;
}

export interface DepthSnapshot {
  readonly at: number;
  readonly bids: readonly BookLevel[];
  readonly asks: readonly BookLevel[];
}

export const IMBALANCE_BANDS = [0.005, 0.01, 0.02] as const;
/** Review walk uses this quote size when the strategy stake is unknown. */
export const REVIEW_WALK_QUOTE_USD = 1_000;

export function bookMid(bids: readonly BookLevel[], asks: readonly BookLevel[]): number | null {
  const bid = bids.reduce<number | null>((best, level) => (level.price > 0 && level.qty > 0 && (best === null || level.price > best) ? level.price : best), null);
  const ask = asks.reduce<number | null>((best, level) => (level.price > 0 && level.qty > 0 && (best === null || level.price < best) ? level.price : best), null);
  if (bid === null || ask === null || ask < bid) return null;
  return (bid + ask) / 2;
}

export function bidAskSpreadPct(bid: number | null, ask: number | null): number | null {
  if (bid === null || ask === null || !(bid > 0) || !(ask >= bid)) return null;
  const mid = (bid + ask) / 2;
  return mid > 0 ? ((ask - bid) / mid) * 100 : null;
}

function quoteInBand(levels: readonly BookLevel[], mid: number, band: number, side: "bid" | "ask"): number {
  let quote = 0;
  for (const level of levels) {
    if (!(level.price > 0) || !(level.qty > 0)) continue;
    const distance = Math.abs(level.price / mid - 1);
    if (distance > band + 1e-12) continue;
    if (side === "bid" && level.price > mid) continue;
    if (side === "ask" && level.price < mid) continue;
    quote += level.price * level.qty;
  }
  return quote;
}

/** (bid quote − ask quote) / (bid quote + ask quote) inside the band. Null when the band is empty. */
export function depthImbalance(bids: readonly BookLevel[], asks: readonly BookLevel[], band: number): DepthImbalance {
  const mid = bookMid(bids, asks);
  if (mid === null || !(band > 0)) return { bandPct: band * 100, value: null, bidQuote: null, askQuote: null };
  const bidQuote = quoteInBand(bids, mid, band, "bid");
  const askQuote = quoteInBand(asks, mid, band, "ask");
  const total = bidQuote + askQuote;
  return {
    bandPct: Math.round(band * 1000) / 10,
    value: total > 0 ? (bidQuote - askQuote) / total : null,
    bidQuote,
    askQuote,
  };
}

export function depthImbalances(bids: readonly BookLevel[], asks: readonly BookLevel[]): DepthImbalance[] {
  return IMBALANCE_BANDS.map((band) => depthImbalance(bids, asks, band));
}

/** Walk the ask (buy) or bid (sell) until `quoteUsd` is filled. Incomplete walks still report the filled average. */
export function walkBook(side: "buy" | "sell", bids: readonly BookLevel[], asks: readonly BookLevel[], quoteUsd: number): WalkFill {
  const empty = { side, quoteUsd, avgPrice: null, slippagePct: null, filledQuote: 0, complete: false };
  const mid = bookMid(bids, asks);
  if (mid === null || !(quoteUsd > 0)) return empty;
  const levels = (side === "buy" ? asks : bids).filter((level) => level.price > 0 && level.qty > 0).sort((a, b) => (side === "buy" ? a.price - b.price : b.price - a.price));
  let left = quoteUsd;
  let base = 0;
  let spent = 0;
  for (const level of levels) {
    if (left <= 1e-9) break;
    const levelQuote = level.price * level.qty;
    const takeQuote = Math.min(left, levelQuote);
    spent += takeQuote;
    base += takeQuote / level.price;
    left -= takeQuote;
  }
  if (!(base > 0) || !(spent > 0)) return empty;
  const avgPrice = spent / base;
  const slippagePct = side === "buy" ? ((avgPrice - mid) / mid) * 100 : ((mid - avgPrice) / mid) * 100;
  return { side, quoteUsd, avgPrice, slippagePct, filledQuote: spent, complete: left <= 1e-6 };
}

function median(values: readonly number[]): number | null {
  const xs = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (xs.length === 0) return null;
  const mid = Math.floor(xs.length / 2);
  return xs.length % 2 === 1 ? xs[mid]! : (xs[mid - 1]! + xs[mid]!) / 2;
}

function binsOf(levels: readonly BookLevel[], mid: number, side: "bid" | "ask"): Map<number, number> {
  const out = new Map<number, number>();
  const width = mid * 0.001;
  for (const level of levels) {
    if (!(level.price > 0) || !(level.qty > 0)) continue;
    if (side === "bid" && level.price > mid) continue;
    if (side === "ask" && level.price < mid) continue;
    const key = Math.round(level.price / width) * width;
    out.set(key, (out.get(key) ?? 0) + level.price * level.qty);
  }
  return out;
}

/** Large resting quote, kept when it appears in at least half of the snapshots (minimum two). */
export function restingWalls(snapshots: readonly DepthSnapshot[], minQuoteUsd = 25_000): RestingWall[] {
  const usable = snapshots.filter((snapshot) => bookMid(snapshot.bids, snapshot.asks) !== null);
  if (usable.length === 0) return [];
  const seen = new Map<string, { side: "bid" | "ask"; price: number; quoteUsd: number; snapshots: number }>();
  for (const snapshot of usable) {
    const mid = bookMid(snapshot.bids, snapshot.asks)!;
    for (const side of ["bid", "ask"] as const) {
      const bins = binsOf(side === "bid" ? snapshot.bids : snapshot.asks, mid, side);
      const typical = median([...bins.values()]);
      for (const [price, quoteUsd] of bins) {
        if (quoteUsd < minQuoteUsd) continue;
        if (typical !== null && quoteUsd < typical * 5) continue;
        const key = `${side}:${Math.round(price)}`;
        const row = seen.get(key) ?? { side, price, quoteUsd: 0, snapshots: 0 };
        row.snapshots += 1;
        row.quoteUsd = Math.max(row.quoteUsd, quoteUsd);
        seen.set(key, row);
      }
    }
  }
  return [...seen.values()]
    .map((row) => ({ ...row, persistent: usable.length >= 2 && row.snapshots >= Math.ceil(usable.length / 2) }))
    .sort((a, b) => b.quoteUsd - a.quoteUsd)
    .slice(0, 8);
}

/**
 * A large wall that is gone on the next snapshot while the later mid has not
 * reached it. Two snapshots are required. This is a heuristic, not intent.
 */
export function spoofWalls(snapshots: readonly DepthSnapshot[], minQuoteUsd = 25_000): SpoofWall[] {
  const ordered = [...snapshots].filter((snapshot) => snapshot.at > 0).sort((a, b) => a.at - b.at);
  const found: SpoofWall[] = [];
  for (let i = 0; i < ordered.length - 1; i++) {
    const prev = ordered[i]!;
    const next = ordered[i + 1]!;
    const mid = bookMid(prev.bids, prev.asks);
    const later = bookMid(next.bids, next.asks);
    if (mid === null || later === null) continue;
    for (const side of ["bid", "ask"] as const) {
      const before = binsOf(side === "bid" ? prev.bids : prev.asks, mid, side);
      const after = binsOf(side === "bid" ? next.bids : next.asks, later, side);
      const typical = median([...before.values()]);
      for (const [price, quoteUsd] of before) {
        if (quoteUsd < minQuoteUsd || (typical !== null && quoteUsd < typical * 5)) continue;
        const still = after.get(price) ?? nearestBin(after, price);
        if (still >= quoteUsd * 0.2) continue;
        const reached = side === "bid" ? Math.min(mid, later) <= price : Math.max(mid, later) >= price;
        if (reached) continue;
        found.push({ side, price, quoteUsd, seenAt: prev.at, goneAt: next.at });
      }
    }
  }
  return found.slice(0, 8);
}

function nearestBin(bins: Map<number, number>, price: number): number {
  let best = 0;
  for (const [key, quote] of bins) {
    if (Math.abs(key - price) / price <= 0.001) best = Math.max(best, quote);
  }
  return best;
}

/** 1 when a spoof wall was seen, 0 when two snapshots are clean, null until a second snapshot exists. */
export function spoofGuardValue(snapshots: readonly DepthSnapshot[]): number | null {
  if (snapshots.length < 2) return null;
  return spoofWalls(snapshots).length > 0 ? 1 : 0;
}
