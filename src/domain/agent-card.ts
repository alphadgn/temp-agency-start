import { evaluatePromotion, floorProgressCells, foldCareer } from "./career";
import type { Desk, EmploymentEvent, Rank } from "./events";
import { foldFinancial } from "./financial";
import { liveMarkIndex, overlayLiveMarks, sumPnl, type LiveMark } from "./live-marks";

/**
 * One agent card on the home desk: who the TEMP is, how far up the ladder it
 * is, how much of the holder's limits it may still use today, and its live
 * trades. Live money only: there is no paper book anywhere on the card.
 */

export interface CardTrade {
  readonly id: string;
  readonly market: string;
  readonly size: number;
  /** Dollars. Null when no usable price. */
  readonly pnlUsd: number | null;
  /** Venue lot precision for the size, when known. */
  readonly lotDecimals?: number | null;
}

export interface CardLimits {
  /** Largest per-trade stake across the armed rules, dollars. */
  readonly perOrderUsd: number;
  /** Largest daily cap across the armed rules, dollars. */
  readonly ceilingUsd: number;
  /** What this TEMP committed today, dollars. */
  readonly usedUsd: number;
  /** Ceiling less everything committed today by every TEMP: the cap is shared. */
  readonly roomLeftUsd: number;
}

export interface AgentCard {
  readonly tempId: number;
  readonly rank: Rank;
  readonly desk: Desk | null;
  readonly onDuty: boolean;
  readonly promotable: boolean;
  /** 0-100. */
  readonly floorProgressPct: number;
  /** 0-7 cells, as the ladder is drawn. */
  readonly floorCells: number;
  readonly limits: CardLimits | null;
  /** Dollars in open positions at cost. */
  readonly deployedUsd: number;
  readonly openPnlUsd: number | null;
  readonly active: readonly CardTrade[];
  readonly history: readonly CardTrade[];
  readonly resting: number;
}

/** The slice of a proposal row the card needs. */
export interface CardProposal {
  readonly tempId: number;
  readonly state: string;
  readonly limitCents: number;
  readonly shares: number;
  readonly decidedAt: string | null;
}

export interface CardCaps {
  readonly perOrderUsd: number;
  readonly ceilingUsd: number;
}

const COMMITTED = ["approved", "placing", "placed", "resting"];
export const FLOOR_CELLS = 7;

function committedTodayUsd(rows: readonly CardProposal[], dayStartMs: number): number {
  return rows
    .filter(
      (p) =>
        COMMITTED.includes(p.state) &&
        p.decidedAt !== null &&
        Date.parse(p.decidedAt) >= dayStartMs,
    )
    .reduce((s, p) => s + (p.limitCents * p.shares) / 100, 0);
}

export function agentCard(input: {
  readonly tempId: number;
  readonly events: readonly EmploymentEvent[];
  readonly desk: Desk | null;
  readonly proposals: readonly CardProposal[];
  readonly caps: CardCaps | null;
  readonly dayStartMs: number;
  /** Open Positions' live marks; when given, open trades use them instead of the fill-time mark. */
  readonly liveMarks?: readonly LiveMark[];
}): AgentCard {
  const { tempId, events, proposals, caps, dayStartMs } = input;
  const career = foldCareer(tempId, events);
  const book = foldFinancial(tempId, events);
  const cells = floorProgressCells(career);

  const open = book.positions.filter((p) => !p.settled);
  const closed = book.positions.filter((p) => p.settled);

  const mine = proposals.filter((p) => p.tempId === tempId);
  const limits: CardLimits | null = caps
    ? {
        perOrderUsd: caps.perOrderUsd,
        ceilingUsd: caps.ceilingUsd,
        usedUsd: committedTodayUsd(mine, dayStartMs),
        roomLeftUsd: Math.max(0, caps.ceilingUsd - committedTodayUsd(proposals, dayStartMs)),
      }
    : null;

  const index = liveMarkIndex((input.liveMarks ?? []).filter((m) => m.tempId === tempId));
  const active = overlayLiveMarks(
    open.map((p) => ({ id: p.positionId, market: p.market, size: p.shares, pnlUsd: p.unrealisedUsd })),
    index,
  );
  const marked = active.some((t) => index.has(t.id));

  return {
    tempId,
    rank: career.rank,
    desk: input.desk,
    onDuty: input.desk !== null,
    promotable: evaluatePromotion(career).promotable,
    floorProgressPct: Math.round((cells / FLOOR_CELLS) * 100),
    floorCells: cells,
    limits,
    deployedUsd: book.costBasisUsd,
    openPnlUsd: marked ? sumPnl(active) : book.unrealisedUsd,
    active,
    history: closed
      .slice(-3)
      .reverse()
      .map((p) => ({
        id: p.positionId,
        market: p.market,
        size: p.shares,
        pnlUsd: p.markCents === null ? null : (p.shares * (p.markCents - p.costCents)) / 100,
      })),
    resting: mine.filter((p) => p.state === "placed" || p.state === "resting").length,
  };
}

/** The holder's limits, from the armed rules: the largest stake and the largest daily cap. */
export function capsFrom(
  rules: readonly { readonly max_stake_usd: number; readonly daily_cap_usd: number }[],
): CardCaps | null {
  if (rules.length === 0) return null;
  return {
    perOrderUsd: Math.max(...rules.map((r) => r.max_stake_usd)),
    ceilingUsd: Math.max(...rules.map((r) => r.daily_cap_usd)),
  };
}

/** Dollars, two places, thousands separated. */
export function money(v: number): string {
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Signed dollars with enough precision for small positions: two places from
 * a cent up, four under a cent, and an unsigned $0.00 only for exactly zero.
 */
export function signedMoney(v: number | null): string {
  if (v === null) return "unpriced";
  const a = Math.abs(v);
  if (a === 0) return money(0);
  const digits = a < 0.01 ? 4 : 2;
  const body = `$${a.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
  if (body === "$0.0000") return money(0);
  return `${v < 0 ? "-" : "+"}${body}`;
}
