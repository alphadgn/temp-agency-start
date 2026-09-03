import { evaluatePromotion, foldCareer, type CareerRecord } from "./career";
import { foldBooks } from "./financial";
import type { Desk, EmploymentEvent, Ledger, Rank } from "./events";
import { copilotProposals, type OrderProposal } from "./proposal";
import type { RosterEntry } from "./roster";

/**
 * The holder's desk, folded in one read. Every figure on /dashboard comes from
 * here rather than from the page, so a number on screen can always be checked
 * against the record it came from.
 *
 * Pure. No clock read inside; callers pass nowMs.
 */

/** Group a flat event array into per-TEMP ledgers. */
export function toLedgers(
  tempIds: readonly number[],
  events: readonly EmploymentEvent[],
): readonly Ledger[] {
  return tempIds.map((tempId) => ({
    tempId,
    events: events.filter((e) => e.tempId === tempId),
  }));
}

export interface ExcludedPosition {
  readonly positionId: string;
  readonly market: string;
  readonly settled: boolean;
}

export interface DeskTempRow {
  readonly tempId: number;
  readonly name: string;
  readonly rank: Rank;
  readonly desk: Desk | null;
  readonly onShift: boolean;
  readonly xp: number;
  readonly promotable: boolean;
  readonly costBasisCents: number;
  /** Null when this TEMP holds an open position with no usable mark. */
  readonly markedValueCents: number | null;
  readonly excludedPositions: readonly ExcludedPosition[];
}

export interface DeskSummary {
  readonly staff: number;
  readonly onShift: number;
  readonly promotable: number;
  /** TEMPs holding at least one open position. */
  readonly booksHeld: number;
  /** Paper and live are never summed. Each is folded on its own. */
  readonly books: { readonly paper: BookPnl; readonly live: BookPnl };

  readonly costBasisCents: number;
  /** Only positions with a usable mark contribute. */
  readonly markedValueCents: number;
  /** Null when any open position has no usable mark. */
  readonly openPnlCents: number | null;
  /** Null when any settled position had no usable price. */
  readonly realisedPnlCents: number | null;
  /** Null when either side is unknown. Never a partial total. */
  readonly totalPnlCents: number | null;
  readonly marksComplete: boolean;
  readonly excludedPositions: readonly ExcludedPosition[];

  readonly fills: number;
  readonly closedPositions: number;
  readonly wins: number;
  /** Null when nothing has closed with a usable price. Never 0 for unknown. */
  readonly hitRate: number | null;
  readonly refusals: number;

  readonly xp: number;

  readonly temps: readonly DeskTempRow[];
  readonly proposals: readonly OrderProposal[];
  readonly nowMs: number;
}

function rowFor(
  entry: RosterEntry,
  ledger: Ledger,
): { row: DeskTempRow; career: CareerRecord; excluded: ExcludedPosition[] } {
  const career = foldCareer(entry.tempId, ledger.events);
  const books = foldBooks(entry.tempId, ledger.events);
  const book = { positions: [...books.paper.positions, ...books.live.positions] };
  const excluded: ExcludedPosition[] = book.positions
    .filter((p) => p.markCents === null)
    .map((p) => ({ positionId: p.positionId, market: p.market, settled: p.settled }));

  const openUnpriced = book.positions.some((p) => !p.settled && p.markCents === null);
  const markedValueCents = openUnpriced
    ? null
    : Math.round(
        book.positions
          .filter((p) => !p.settled && p.markCents !== null)
          .reduce((sum, p) => sum + p.shares * (p.markCents ?? 0), 0),
      );

  return {
    career,
    excluded,
    row: {
      tempId: entry.tempId,
      name: entry.name,
      rank: career.rank,
      desk: career.currentDesk,
      onShift: career.onShift,
      xp: career.xp,
      promotable: evaluatePromotion(career).promotable,
      costBasisCents: Math.round(
        book.positions.filter((p) => !p.settled).reduce((s, p) => s + p.shares * p.costCents, 0),
      ),
      markedValueCents,
      excludedPositions: excluded,
    },
  };
}

export function deskSummary(
  ledgers: readonly Ledger[],
  roster: readonly RosterEntry[],
  nowMs: number,
): DeskSummary {
  const byId = new Map(ledgers.map((l) => [l.tempId, l]));

  let staff = 0;
  let onShift = 0;
  let promotable = 0;
  let booksHeld = 0;
  const split: Record<"paper" | "live", { open: number; openCost: number; realised: number; openUnpriced: number; settledUnpriced: number; positions: number }> = {
    paper: { open: 0, openCost: 0, realised: 0, openUnpriced: 0, settledUnpriced: 0, positions: 0 },
    live: { open: 0, openCost: 0, realised: 0, openUnpriced: 0, settledUnpriced: 0, positions: 0 },
  };
  let costBasisCents = 0;
  let markedValueCents = 0;
  let realisedCents = 0;
  let openCostPricedCents = 0;
  let openUnpricedCount = 0;
  let settledUnpricedCount = 0;
  let fills = 0;
  let closedPositions = 0;
  let wins = 0;
  let refusals = 0;
  let xp = 0;

  const excludedPositions: ExcludedPosition[] = [];
  const temps: DeskTempRow[] = [];
  const proposals: OrderProposal[] = [];

  for (const entry of roster) {
    const ledger = byId.get(entry.tempId) ?? { tempId: entry.tempId, events: [] };
    const { row, career, excluded } = rowFor(entry, ledger);

    staff += 1;
    if (row.onShift) onShift += 1;
    if (row.promotable) promotable += 1;
    xp += career.xp;
    temps.push(row);
    excludedPositions.push(...excluded);

    const both = foldBooks(entry.tempId, ledger.events);
    const book = { positions: [...both.paper.positions, ...both.live.positions] };
    if (book.positions.some((p) => !p.settled)) booksHeld += 1;

    for (const p of book.positions) {
      const s = split[p.simulated ? "paper" : "live"];
      s.positions += 1;
      if (p.settled) {
        if (p.markCents === null) s.settledUnpriced += 1;
        else s.realised += p.shares * (p.markCents - p.costCents);
      } else if (p.markCents === null) {
        s.openUnpriced += 1;
      } else {
        s.open += p.shares * (p.markCents - p.costCents);
        s.openCost += p.shares * p.costCents;
      }
      if (p.settled) {
        if (p.markCents === null) {
          settledUnpricedCount += 1;
          continue;
        }
        closedPositions += 1;
        const pnl = p.shares * (p.markCents - p.costCents);
        realisedCents += pnl;
        if (pnl > 0) wins += 1;
        continue;
      }
      costBasisCents += p.shares * p.costCents;
      if (p.markCents === null) {
        openUnpricedCount += 1;
        continue;
      }
      markedValueCents += p.shares * p.markCents;
      openCostPricedCents += p.shares * p.costCents;
    }

    for (const event of ledger.events) {
      if (event.type === "signature" && event.state === "signed") fills += 1;
      if (event.type === "adjudication" && event.outcome === "refused") refusals += 1;
    }

    proposals.push(...copilotProposals(entry.tempId, ledger.events));
  }

  const openPnlCents =
    openUnpricedCount === 0 ? Math.round(markedValueCents - openCostPricedCents) : null;
  const realisedPnlCents = settledUnpricedCount === 0 ? Math.round(realisedCents) : null;
  const totalPnlCents =
    openPnlCents === null || realisedPnlCents === null ? null : openPnlCents + realisedPnlCents;

  return {
    staff,
    onShift,
    promotable,
    booksHeld,
    books: {
      paper: bookPnl(split.paper),
      live: bookPnl(split.live),
    },
    costBasisCents: Math.round(costBasisCents),
    markedValueCents: Math.round(markedValueCents),
    openPnlCents,
    realisedPnlCents,
    totalPnlCents,
    marksComplete: openUnpricedCount === 0 && settledUnpricedCount === 0,
    excludedPositions,
    fills,
    closedPositions,
    wins,
    hitRate: closedPositions > 0 ? wins / closedPositions : null,
    refusals,
    xp,
    temps,
    proposals: proposals.sort((a, b) => b.at - a.at),
    nowMs,
  };
}

/** One book's money, with unknown marks excluded rather than guessed at. */
export interface BookPnl {
  readonly positions: number;
  readonly openPnlCents: number | null;
  readonly realisedPnlCents: number | null;
  readonly totalPnlCents: number | null;
  readonly marksComplete: boolean;
}

function bookPnl(s: {
  open: number;
  realised: number;
  openUnpriced: number;
  settledUnpriced: number;
  positions: number;
}): BookPnl {
  const openPnlCents = s.openUnpriced === 0 ? Math.round(s.open) : null;
  const realisedPnlCents = s.settledUnpriced === 0 ? Math.round(s.realised) : null;
  return {
    positions: s.positions,
    openPnlCents,
    realisedPnlCents,
    totalPnlCents:
      openPnlCents === null || realisedPnlCents === null ? null : openPnlCents + realisedPnlCents,
    marksComplete: s.openUnpriced === 0 && s.settledUnpriced === 0,
  };
}
