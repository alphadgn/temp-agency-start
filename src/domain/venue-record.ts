/**
 * The Employment Record by venue: what each venue holds, what our record
 * says, and where the two agree. Pure: no I/O.
 *
 * Money only: nothing here touches XP or rank. Live and paper are never
 * added together.
 */

import type { FillPayload } from "./fills";

export type RecordVenue = "kraken" | "robinhood" | "kalshi";
export const RECORD_VENUES: readonly RecordVenue[] = ["kraken", "robinhood", "kalshi"];

export interface ModeTotals {
  readonly realisedUsd: number;
  readonly feesUsd: number;
  readonly fills: number;
  readonly closingFills: number;
}

const ZERO: ModeTotals = { realisedUsd: 0, feesUsd: 0, fills: 0, closingFills: 0 };

/** Realised P&L and fees for one venue from our fill record, live and paper apart. */
export function venueFillTotals(fills: readonly FillPayload[], venue: string): { live: ModeTotals; paper: ModeTotals } {
  const add = (t: ModeTotals, f: FillPayload): ModeTotals => ({
    realisedUsd: t.realisedUsd + (f.realisedUsd ?? 0),
    feesUsd: t.feesUsd + (Number.isFinite(f.feeUsd) ? f.feeUsd : 0),
    fills: t.fills + 1,
    closingFills: t.closingFills + (f.realisedUsd === undefined ? 0 : 1),
  });
  let live = ZERO;
  let paper = ZERO;
  for (const f of fills) {
    if (f.venue !== venue) continue;
    if (f.mode === "live") live = add(live, f);
    else paper = add(paper, f);
  }
  return { live, paper };
}

export interface VenueTrade {
  readonly tradeId: string;
  readonly orderId: string;
  readonly pair: string;
  readonly side: "buy" | "sell";
  readonly price: number;
  readonly volume: number;
  readonly cost: number;
  readonly fee: number;
  readonly timeMs: number;
}

export type ReconcileStatus = "matched" | "not_in_venue_history" | "venue_not_read" | "paper";

export interface ReconciledFill {
  readonly fill: FillPayload;
  readonly status: ReconcileStatus;
  /** When matched: the venue's own fee and price, for comparison. */
  readonly venuePrice: number | null;
  readonly venueFee: number | null;
}

export interface Reconciliation {
  readonly rows: readonly ReconciledFill[];
  /** Venue trades on orders this app placed that our record does not have. */
  readonly missingFromRecord: readonly VenueTrade[];
  /** Venue trades on orders the app did not place: shown as a count, never counted as ours. */
  readonly otherTrades: number;
}

/**
 * Our live fills against the venue's own history. `venueTrades` null = the
 * venue could not be read: every live fill says so, nothing is assumed.
 * Only the window the venue history covers is judged.
 */
export function reconcileFills(args: {
  readonly fills: readonly FillPayload[];
  readonly venue: string;
  readonly venueTrades: readonly VenueTrade[] | null;
  readonly sinceMs: number;
  readonly appOrderIds: ReadonlySet<string>;
}): Reconciliation {
  const mine = args.fills.filter((f) => f.venue === args.venue);
  const byTrade = new Map((args.venueTrades ?? []).map((t) => [t.tradeId, t]));
  const ourTradeIds = new Set(mine.map((f) => f.tradeId));
  const rows: ReconciledFill[] = mine.map((fill) => {
    if (fill.mode === "paper") return { fill, status: "paper", venuePrice: null, venueFee: null };
    if (args.venueTrades === null) return { fill, status: "venue_not_read", venuePrice: null, venueFee: null };
    const t = byTrade.get(fill.tradeId);
    if (t) return { fill, status: "matched", venuePrice: t.price, venueFee: t.fee };
    // Older than the history read: not judged.
    if (Date.parse(fill.filledAt) < args.sinceMs) return { fill, status: "venue_not_read", venuePrice: null, venueFee: null };
    return { fill, status: "not_in_venue_history", venuePrice: null, venueFee: null };
  });
  const appOrders = new Set([...args.appOrderIds, ...mine.filter((f) => f.mode === "live").map((f) => f.orderId)]);
  const missing: VenueTrade[] = [];
  let other = 0;
  for (const t of args.venueTrades ?? []) {
    if (ourTradeIds.has(t.tradeId)) continue;
    if (appOrders.has(t.orderId)) missing.push(t);
    else other += 1;
  }
  return { rows, missingFromRecord: missing, otherTrades: other };
}

export interface SectionFigures {
  readonly venue: RecordVenue;
  /** Real balance read from the venue; null = not read (see the section's note). */
  readonly balanceUsd: number | null;
  readonly balanceComplete: boolean;
  readonly live: { readonly realisedUsd: number; readonly feesUsd: number; readonly unrealisedUsd: number | null };
  readonly paper: { readonly realisedUsd: number; readonly feesUsd: number; readonly unrealisedUsd: number | null };
}

export interface AgentTotal {
  /** Sum of venue balances that were read; `balancesMissing` names the rest. */
  readonly balanceUsd: number | null;
  readonly balancesMissing: readonly RecordVenue[];
  readonly balanceComplete: boolean;
  readonly live: { readonly realisedUsd: number; readonly feesUsd: number; readonly unrealisedUsd: number | null };
  readonly paper: { readonly realisedUsd: number; readonly feesUsd: number; readonly unrealisedUsd: number | null };
}

const addNullable = (a: number | null, b: number | null): number | null => (a === null || b === null ? null : a + b);

/** The TEMP Agent total: the sum of the venue sections, live and paper kept apart. */
export function agentTotal(sections: readonly SectionFigures[]): AgentTotal {
  const read = sections.filter((s) => s.balanceUsd !== null);
  const sum = (pick: (s: SectionFigures) => number) => sections.reduce((x, s) => x + pick(s), 0);
  const sumN = (pick: (s: SectionFigures) => number | null) => sections.reduce<number | null>((x, s) => addNullable(x, pick(s)), 0);
  return {
    balanceUsd: read.length === 0 ? null : read.reduce((x, s) => x + (s.balanceUsd ?? 0), 0),
    balancesMissing: sections.filter((s) => s.balanceUsd === null).map((s) => s.venue),
    balanceComplete: read.every((s) => s.balanceComplete),
    live: { realisedUsd: sum((s) => s.live.realisedUsd), feesUsd: sum((s) => s.live.feesUsd), unrealisedUsd: sumN((s) => s.live.unrealisedUsd) },
    paper: { realisedUsd: sum((s) => s.paper.realisedUsd), feesUsd: sum((s) => s.paper.feesUsd), unrealisedUsd: sumN((s) => s.paper.unrealisedUsd) },
  };
}
