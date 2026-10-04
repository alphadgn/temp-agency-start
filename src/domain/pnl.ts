import type { EmploymentEvent, FinancialResultEvent } from "./events";

/**
 * The track record's P&L, folded once from the record so every figure and
 * every chart on the page agrees:
 *
 * - One entry per position: the latest event for it wins, so a position
 *   marked or settled twice is never counted twice.
 * - Realised P&L is net of the fees actually charged.
 * - A position with no usable price is left out and counted, never valued at
 *   cost or at zero.
 *
 * The curve moves only where a position closed: a mark exists where money was
 * actually realised and nowhere else. Pure: the caller passes the clock.
 */

export interface PnlTrade {
  readonly positionId: string;
  readonly tempId: number;
  readonly market: string;
  readonly shares: number;
  readonly costUsd: number;
  /** Dollars, after fees on closed trades. Null when no usable price. */
  readonly pnlUsd: number | null;
  readonly atMs: number;
}

export interface PnlPoint {
  readonly atMs: number;
  /** Running realised P&L after fees, dollars. */
  readonly cumUsd: number;
}

export interface PnlBook {
  readonly tempId: number | null;
  readonly realisedUsd: number;
  /** Null when an open position has no usable mark. */
  readonly unrealisedUsd: number | null;
  readonly feesUsd: number;
  readonly costBasisUsd: number;
  readonly wins: number;
  readonly losses: number;
  /** Closed trades realised since the start of the day passed in. */
  readonly todayUsd: number;
  readonly open: readonly PnlTrade[];
  /** Newest first. */
  readonly closed: readonly PnlTrade[];
  readonly curve: readonly PnlPoint[];
  /** Positions left out because no price was usable. */
  readonly unpriced: number;
}

function latestPositions(
  events: readonly EmploymentEvent[],
  tempId: number | null,
): FinancialResultEvent[] {
  const latest = new Map<string, FinancialResultEvent>();
  for (const e of [...events].sort((a, b) => a.at - b.at)) {
    if (e.type !== "financial_result") continue;
    // LIVE books only. PAPER is charted separately and never mixed in.
    if (e.mode === "paper") continue;
    if (tempId !== null && e.tempId !== tempId) continue;
    latest.set(`${e.tempId}:${e.positionId}`, e);
  }
  return [...latest.values()];
}

/** One TEMP's book, or the whole roster's when tempIds lists several. */
export function pnlBook(
  events: readonly EmploymentEvent[],
  tempIds: readonly number[],
  dayStartMs: number,
): PnlBook {
  const ids = new Set(tempIds);
  const rows = latestPositions(events, null).filter((e) => ids.has(e.tempId));

  let realisedUsd = 0;
  let feesUsd = 0;
  let costBasisUsd = 0;
  let unrealised = 0;
  let unpricedOpen = 0;
  let unpriced = 0;
  let wins = 0;
  let losses = 0;
  let todayUsd = 0;
  const open: PnlTrade[] = [];
  const closed: PnlTrade[] = [];

  for (const e of rows) {
    const cost = (e.shares * e.costCents) / 100;
    const fee = (e.feeCents ?? 0) / 100;
    feesUsd += fee;
    const base = {
      positionId: e.positionId,
      tempId: e.tempId,
      market: e.market,
      shares: e.shares,
      costUsd: cost,
      atMs: e.at,
    };
    if (e.settled) {
      if (e.markCents === null) {
        unpriced += 1;
        closed.push({ ...base, pnlUsd: null });
        continue;
      }
      const pnl = (e.shares * e.markCents) / 100 - cost - fee;
      realisedUsd += pnl;
      if (pnl > 0) wins += 1;
      else if (pnl < 0) losses += 1;
      if (e.at >= dayStartMs) todayUsd += pnl;
      closed.push({ ...base, pnlUsd: pnl });
      continue;
    }
    costBasisUsd += cost;
    if (e.markCents === null) {
      unpriced += 1;
      unpricedOpen += 1;
      open.push({ ...base, pnlUsd: null });
      continue;
    }
    const pnl = (e.shares * e.markCents) / 100 - cost;
    unrealised += pnl;
    open.push({ ...base, pnlUsd: pnl });
  }

  closed.sort((a, b) => b.atMs - a.atMs);
  const curve: PnlPoint[] = [];
  let run = 0;
  for (const t of [...closed].reverse()) {
    if (t.pnlUsd === null) continue;
    run += t.pnlUsd;
    const last = curve[curve.length - 1];
    // Several closes at one instant: one mark, after all of them.
    if (last && last.atMs === t.atMs) curve[curve.length - 1] = { atMs: t.atMs, cumUsd: run };
    else curve.push({ atMs: t.atMs, cumUsd: run });
  }

  return {
    tempId: tempIds.length === 1 ? tempIds[0]! : null,
    realisedUsd,
    unrealisedUsd: unpricedOpen > 0 ? null : unrealised,
    feesUsd,
    costBasisUsd,
    wins,
    losses,
    todayUsd,
    open,
    closed,
    curve,
    unpriced,
  };
}

/** The curve from a moment on, starting from the running total at that moment. */
export function curveSince(curve: readonly PnlPoint[], fromMs: number): PnlPoint[] {
  if (!Number.isFinite(fromMs)) return [...curve];
  const before = curve.filter((p) => p.atMs < fromMs);
  const start = before.length > 0 ? before[before.length - 1]!.cumUsd : 0;
  return [{ atMs: fromMs, cumUsd: start }, ...curve.filter((p) => p.atMs >= fromMs)];
}

/** Wins over closed priced trades, 0-100, or null with none closed. */
export function winRatePct(book: PnlBook): number | null {
  const n = book.wins + book.losses;
  return n === 0 ? null : Math.round((book.wins / n) * 100);
}
