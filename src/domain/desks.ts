import { DESK_TITLE, RANK_ORDER, RANK_TITLE, type Desk, type Rank } from "./events";

/**
 * Desk gating. A desk is a destination; a TEMP may only be assigned to one
 * its rank has reached. Training is open to every rank.
 */

export type DeskLevel = 0 | 1 | 2 | 3 | 4;

export const DESK_LEVEL: Record<Desk, DeskLevel> = {
  training: 0,
  research: 1,
  research_ii: 2,
  copilot: 3,
  floor: 4,
};

export const DESK_ORDER: readonly Desk[] = ["research", "research_ii", "copilot", "floor", "training"];

export const DESK_BRIEF: Record<Desk, string> = {
  research: "Forms views and records decisions. Places nothing.",
  research_ii: "Same questions as Research. Analysts research and place nothing. Junior Trader and above may paper trade inside the career mandate.",
  copilot: "Proposes an order and waits. Only your signature completes it.",
  floor: "Works to a standing mandate you set, inside a drawdown and turnover ceiling.",
  training: "Modules that pay XP against a named skill. Never produces a position.",
};

export const DESK_RANK_FLOOR: Record<Desk, Rank> = {
  training: "intern",
  research: "intern",
  research_ii: "analyst",
  copilot: "junior_trader",
  floor: "senior_trader",
};

/** The rung a rank sits on, 1-4. Trader shares L3 with junior trader. */
export const RANK_LEVEL: Record<Rank, DeskLevel> = {
  intern: 1,
  analyst: 2,
  junior_trader: 3,
  trader: 3,
  senior_trader: 4,
  floor_trader: 4,
};

export function rankReaches(rank: Rank, desk: Desk): boolean {
  return RANK_LEVEL[rank] >= DESK_LEVEL[desk];
}

export function rankAtLeast(rank: Rank, floor: Rank): boolean {
  return RANK_ORDER.indexOf(rank) >= RANK_ORDER.indexOf(floor);
}

/** Plain sentence explaining why a rank cannot work a desk. */
export function deskGateReason(rank: Rank, desk: Desk): string | null {
  if (rankReaches(rank, desk)) return null;
  return `${RANK_TITLE[rank]} has not reached ${DESK_TITLE[desk]}. The floor is ${RANK_TITLE[DESK_RANK_FLOOR[desk]]}.`;
}

/** Rungs still to clear before a rank reaches a desk. */
export function rungGap(rank: Rank, desk: Desk): number {
  const floor = DESK_RANK_FLOOR[desk];
  return Math.max(0, RANK_ORDER.indexOf(floor) - RANK_ORDER.indexOf(rank));
}

/** Default desk when hiring a TEMP from the roster page: Interns enter Training; higher ranks take their top desk. */
export function defaultHireDesk(rank: Rank): Desk {
  if (rankReaches(rank, "floor")) return "floor";
  if (rankReaches(rank, "copilot")) return "copilot";
  if (rankReaches(rank, "research_ii")) return "research_ii";
  return "training";
}
