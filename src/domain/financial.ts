import type { EmploymentEvent, FinancialResultEvent } from "./events";

/**
 * Money. Separate type, separate fold. Nothing here may reach CareerRecord.
 */
export interface PositionValuation {
  readonly positionId: string;
  readonly market: string;
  /** Null on spot: buying an asset outright has no outcome to pick. */
  readonly outcome: "yes" | "no" | null;
  readonly shares: number;
  readonly costCents: number;
  /** null means no usable price. Never substituted with cost, never 0. */
  readonly markCents: number | null;
  readonly settled: boolean;
  /** True for Paper desk fills. Marked as simulated everywhere it is shown. */
  readonly simulated: boolean;
  /** Dollars. null when the mark is unknown. */
  readonly unrealisedUsd: number | null;
}

export interface FinancialRecord {
  readonly tempId: number;
  /** Dollars paid for open positions. */
  readonly costBasisUsd: number;
  /** Dollars of open positions that could be valued. */
  readonly markedValueUsd: number;
  /** null when at least one settled position had no usable settlement price. */
  readonly realisedUsd: number | null;
  /** null when at least one open position has no usable mark. */
  readonly unrealisedUsd: number | null;
  /** Dollars of fees actually charged on these positions. */
  readonly feesUsd: number;
  readonly positions: readonly PositionValuation[];
  /** Open positions excluded from the valuation because no price was usable. */
  readonly unpricedPositions: number;
  /** Settled positions excluded from realised P&L because no price was usable. */
  readonly settledUnpriced: number;
  readonly valuationComplete: boolean;
}

function isFinancial(e: EmploymentEvent): e is FinancialResultEvent {
  return e.type === "financial_result";
}

/**
 * One book, folded from the record. There is no practice account: every
 * position here was bought with the holder's own money at a real venue.
 */
export function foldFinancial(
  tempId: number,
  events: readonly EmploymentEvent[],
): FinancialRecord {
  const rows = [...events]
    .filter((e) => e.tempId === tempId)
    .filter(isFinancial)
    .sort((a, b) => a.at - b.at);


  // Latest event per position wins; earlier ones stay on the record.
  const latest = new Map<string, FinancialResultEvent>();
  for (const row of rows) latest.set(row.positionId, row);

  let costBasisUsd = 0;
  let markedValueUsd = 0;
  let realisedUsd = 0;
  let feesUsd = 0;
  let unpricedPositions = 0;
  let settledUnpriced = 0;
  const positions: PositionValuation[] = [];

  for (const row of latest.values()) {
    const cost = (row.shares * row.costCents) / 100;
    const fee = (row.feeCents ?? 0) / 100;
    feesUsd += fee;
    if (row.settled) {
      // No usable settlement price: excluded, never booked as a total loss.
      if (row.markCents === null) settledUnpriced += 1;
      else realisedUsd += (row.shares * row.markCents) / 100 - cost - fee;

      positions.push({
        positionId: row.positionId,
        market: row.market,
        outcome: row.outcome,
        shares: row.shares,
        costCents: row.costCents,
        markCents: row.markCents,
        settled: true,
        simulated: row.simulated === true,
        unrealisedUsd: null,
      });
      continue;
    }

    costBasisUsd += cost;
    if (row.markCents === null) {
      unpricedPositions += 1;
      positions.push({
        positionId: row.positionId,
        market: row.market,
        outcome: row.outcome,
        shares: row.shares,
        costCents: row.costCents,
        markCents: null,
        settled: false,
        simulated: row.simulated === true,
        unrealisedUsd: null,
      });
      continue;
    }
    const value = (row.shares * row.markCents) / 100;
    markedValueUsd += value;
    positions.push({
      positionId: row.positionId,
      market: row.market,
      outcome: row.outcome,
      shares: row.shares,
      costCents: row.costCents,
      markCents: row.markCents,
      settled: false,
      simulated: row.simulated === true,
      unrealisedUsd: value - cost,
    });
  }

  const valuationComplete = unpricedPositions === 0 && settledUnpriced === 0;
  const pricedCost = positions
    .filter((p) => !p.settled && p.markCents !== null)
    .reduce((sum, p) => sum + (p.shares * p.costCents) / 100, 0);

  return {
    tempId,
    feesUsd,
    costBasisUsd,

    markedValueUsd,
    realisedUsd: settledUnpriced === 0 ? realisedUsd : null,
    unrealisedUsd: unpricedPositions === 0 ? markedValueUsd - pricedCost : null,
    positions,
    unpricedPositions,
    settledUnpriced,
    valuationComplete,
  };
}

/** Prices are cents. A share pays $1. Never a percentage. */
export function formatCents(cents: number | null): string {
  if (cents === null) return "unpriced";
  return `${Math.round(cents)}c`;
}

export function formatUsd(usd: number | null, signed = false): string {
  if (usd === null) return "unpriced";
  const sign = signed && usd > 0 ? "+" : usd < 0 ? "-" : "";
  return `${sign}$${Math.abs(usd).toFixed(2)}`;
}
