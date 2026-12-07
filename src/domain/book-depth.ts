/**
 * Depth reads for the Think Tank. The 0.15% spread gate and the $25k
 * thin-book note stay where the checklist already computes them. Nothing
 * here places an order.
 */
import type { BookSide } from "@/domain/kraken-public";
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import { spreadWithinLimit } from "@/domain/scan-indicators";

export const DEPTH_BANDS = [0.005, 0.01, 0.02] as const;
/** Research estimate only. The scan has no order, so the walk uses this notional. */
export const RESEARCH_NOTIONAL_USD = 1_000;
const WALL_MULTIPLE = 5;

export interface DepthLevel {
  readonly price: number;
  readonly qty: number;
}

export interface DepthBook {
  readonly bids: readonly DepthLevel[];
  readonly asks: readonly DepthLevel[];
}

export interface DepthSnapshot {
  readonly at: number;
  readonly mid: number;
  readonly bids: readonly DepthLevel[];
  readonly asks: readonly DepthLevel[];
}

export interface BookWall {
  readonly price: number;
  readonly side: "bid" | "ask";
  readonly notionalUsd: number;
  readonly persistent: boolean;
}

export function bookMid(book: DepthBook | null): number | null {
  if (!book) return null;
  const bid = best(book.bids, "bid");
  const ask = best(book.asks, "ask");
  if (bid === null || ask === null || ask < bid) return null;
  return (bid + ask) / 2;
}

function best(levels: readonly DepthLevel[], side: "bid" | "ask"): number | null {
  if (!levels.length) return null;
  return side === "bid" ? Math.max(...levels.map((level) => level.price)) : Math.min(...levels.map((level) => level.price));
}

export function fromKrakenBook(book: { bids: readonly BookSide[]; asks: readonly BookSide[] } | null): DepthBook | null {
  if (!book || !book.bids.length || !book.asks.length) return null;
  return {
    bids: [...book.bids].sort((a, b) => b.price - a.price),
    asks: [...book.asks].sort((a, b) => a.price - b.price),
  };
}

/** (bid notional − ask notional) / (bid + ask) inside the band around mid. */
export function depthImbalance(book: DepthBook, mid: number, band: number): number | null {
  if (!(mid > 0) || !(band > 0)) return null;
  const bid = notional(book.bids.filter((level) => level.price >= mid * (1 - band)));
  const ask = notional(book.asks.filter((level) => level.price <= mid * (1 + band)));
  if (bid + ask <= 0) return null;
  return (bid - ask) / (bid + ask);
}

function notional(levels: readonly DepthLevel[]): number {
  return levels.reduce((sum, level) => sum + level.price * level.qty, 0);
}

export interface WalkFill {
  readonly notionalUsd: number;
  readonly avgPrice: number | null;
  readonly slippagePct: number | null;
  readonly complete: boolean;
}

/** Buy-side walk of the asks. Slippage is the average fill versus mid, in percent. */
export function walkAsks(book: DepthBook, mid: number, notionalUsd = RESEARCH_NOTIONAL_USD): WalkFill {
  if (!(mid > 0) || !(notionalUsd > 0)) return { notionalUsd, avgPrice: null, slippagePct: null, complete: false };
  let left = notionalUsd;
  let qty = 0;
  let spent = 0;
  for (const level of book.asks) {
    if (!(level.price > 0) || !(level.qty > 0)) continue;
    const room = level.price * level.qty;
    const take = Math.min(room, left);
    spent += take;
    qty += take / level.price;
    left -= take;
    if (left <= 1e-8) break;
  }
  if (spent <= 0 || qty <= 0) return { notionalUsd, avgPrice: null, slippagePct: null, complete: false };
  const avgPrice = spent / qty;
  return {
    notionalUsd,
    avgPrice,
    slippagePct: ((avgPrice - mid) / mid) * 100,
    complete: left <= 1e-8,
  };
}

/**
 * Maker reward:risk after the checklist's maker round trip plus walk slippage.
 * Reported beside the blocking R:R gate. It does not replace that gate.
 */
export function rewardRiskAfterWalk(args: {
  readonly entry: number;
  readonly stop: number;
  readonly target: number;
  readonly direction: "long" | "short";
  readonly slippagePct: number;
}): number | null {
  const { entry, stop, target, direction, slippagePct } = args;
  if (!(entry > 0) || !(stop > 0) || !(target > 0)) return null;
  const slip = entry * (Math.max(0, slippagePct) / 100);
  const fee = entry * (SCAN_CHECKLIST.rewardRisk.makerRoundTripPct / 100);
  const effective = direction === "long" ? entry + slip : entry - slip;
  const risk = direction === "long" ? effective - stop : stop - effective;
  const reward = direction === "long" ? target - effective : effective - target;
  if (!(risk > 0)) return null;
  return (reward - fee) / (risk + fee);
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function bucket(price: number, mid: number): number {
  const step = Math.max(mid * 0.001, 1e-8);
  return Math.round(price / step);
}

/** A level at least 5× the median notional on its side. */
export function largeWalls(book: DepthBook, mid: number): BookWall[] {
  const walls: BookWall[] = [];
  for (const side of ["bid", "ask"] as const) {
    const levels = book[side === "bid" ? "bids" : "asks"];
    const notionals = levels.map((level) => level.price * level.qty).filter((value) => value > 0);
    if (!notionals.length) continue;
    const floor = median(notionals) * WALL_MULTIPLE;
    for (const level of levels) {
      const size = level.price * level.qty;
      if (size >= floor) walls.push({ price: level.price, side, notionalUsd: size, persistent: false });
    }
  }
  return walls.sort((a, b) => a.price - b.price);
}

function wallKey(wall: BookWall, mid: number): string {
  return `${wall.side}:${bucket(wall.price, mid)}`;
}

/** Walls that are large on at least two snapshots. The latest snapshot supplies the price. */
export function persistentWalls(snapshots: readonly DepthSnapshot[]): BookWall[] {
  if (!snapshots.length) return [];
  const counts = new Map<string, { count: number; wall: BookWall }>();
  for (const snap of snapshots) {
    const book = { bids: snap.bids, asks: snap.asks };
    const seen = new Set<string>();
    for (const wall of largeWalls(book, snap.mid)) {
      const key = wallKey(wall, snap.mid);
      if (seen.has(key)) continue;
      seen.add(key);
      const prior = counts.get(key);
      counts.set(key, { count: (prior?.count ?? 0) + 1, wall });
    }
  }
  return [...counts.values()]
    .filter((row) => row.count >= 2)
    .map((row) => ({ ...row.wall, persistent: true }))
    .sort((a, b) => a.price - b.price);
}

/**
 * A large wall on the previous snapshot that is gone on the next, while mid
 * has not reached it. Two snapshots are required. This is a heuristic, not
 * an attribution.
 */
export function spoofFromSnapshots(snapshots: readonly DepthSnapshot[]): { value: 0 | 1 | null; detail: string } {
  if (snapshots.length < 2) {
    return { value: null, detail: "n/a: fewer than two Depth snapshots" };
  }
  const ordered = [...snapshots].sort((a, b) => a.at - b.at);
  const previous = ordered[ordered.length - 2]!;
  const current = ordered[ordered.length - 1]!;
  const gone = largeWalls({ bids: previous.bids, asks: previous.asks }, previous.mid).filter((wall) => {
    const still = largeWalls({ bids: current.bids, asks: current.asks }, current.mid).some(
      (next) => next.side === wall.side && bucket(next.price, current.mid) === bucket(wall.price, previous.mid),
    );
    if (still) return false;
    const reached = wall.side === "ask" ? current.mid >= wall.price : current.mid <= wall.price;
    return !reached;
  });
  if (gone.length === 0) return { value: 0, detail: "no vanished wall before price reached it" };
  const first = gone[0]!;
  return {
    value: 1,
    detail: `${gone.length} large ${first.side} wall${gone.length === 1 ? "" : "s"} vanished before price reached ${first.price}`,
  };
}

export function spreadGate(bid: number | null, ask: number | null): { state: "pass" | "fail"; spreadPct: number | null; detail: string } {
  if (bid === null || ask === null) {
    return { state: "fail", spreadPct: null, detail: "Bid/ask was not read, so the spread gate fails closed." };
  }
  const spread = spreadWithinLimit(bid, ask);
  const limit = SCAN_CHECKLIST.cost.maxSpreadPct;
  return {
    state: spread.pass ? "pass" : "fail",
    spreadPct: spread.spreadPct,
    detail: spread.pass
      ? `Spread ${spread.spreadPct?.toFixed(3)}% is within ${limit}%.`
      : `Spread ${spread.spreadPct?.toFixed(3)}% is wider than ${limit}%.`,
  };
}

export function thinBookGate(quoteUsd: number | null): { state: "pass" | "fail" | "na"; detail: string } {
  const floor = SCAN_CHECKLIST.deepCheck.minTopBookQuoteUsd;
  if (quoteUsd === null) return { state: "na", detail: "Top of book was not read." };
  if (quoteUsd < floor) return { state: "fail", detail: `Thinner side ${Math.round(quoteUsd)} USD is under ${floor} USD.` };
  return { state: "pass", detail: `Thinner side ${Math.round(quoteUsd)} USD is at least ${floor} USD.` };
}
