import { RANK_ORDER, type Rank } from "@/domain/events";

export const PAPER_START_USD = 10_000;
export const CLOSE_MIN_NET_USD = 5;
export const CLOSE_POINTS = 100;
export const DAILY_SCORE_LIMIT = 20;
export const PROMOTION_POINTS = 50;
export const PROMOTION_MAX_POINTS = 250;
export const THINK_TANK_OPEN_LIMIT = 100;
export const THINK_TANK_INTERVAL_HOURS = 4;
export type MoneyPool = "paper" | "live";
export function analystOrHigher(rank: Rank) { return RANK_ORDER.indexOf(rank) >= RANK_ORDER.indexOf("analyst"); }
export function nyDay(at: number) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(at);
  const value = (kind: string) => parts.find((p) => p.type === kind)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}
export function isThinkTankScoringCycle(at: number) {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23" }).format(at)) === 9;
}
export function effectiveHeldCount(observed: number | null, lastKnown: number | null) {
  return observed === null ? lastKnown : Math.max(0, Math.trunc(observed));
}
export function entryEligibility(input: { held: number | null; ranks: readonly Rank[]; mode: MoneyPool; liveUnlock: boolean; override: boolean; approved: boolean }) {
  if (input.held === null) return "Holdings unknown. Retry the ownership read.";
  if (input.held < 1) return "A holder with at least one TEMP is required.";
  if (!input.ranks.some(analystOrHigher)) return "An Analyst-or-higher agent held now is required. Interns never trade.";
  if (input.mode === "live" && !input.liveUnlock && !input.override) return "Earn the live unlock through a Floor Trader or record an Analyst-or-higher override.";
  if (input.mode === "live" && !input.approved) return "Live approval is required.";
  return null;
}
export function openSlotLimit(held: number, strategyMax: number | null) {
  return Math.min(Math.max(0, Math.trunc(held)), strategyMax === null ? Infinity : Math.max(0, Math.trunc(strategyMax)));
}
export function closePoints(input: { netUsd: number; dailyCount: number; forced: boolean; holder: boolean; thinkTank?: boolean; designated?: boolean }) {
  if (!Number.isFinite(input.netUsd) || input.netUsd < CLOSE_MIN_NET_USD || input.forced) return 0;
  if (input.thinkTank) return input.designated ? CLOSE_POINTS : 0;
  return input.holder && input.dailyCount < DAILY_SCORE_LIMIT ? CLOSE_POINTS : 0;
}
export function promotionPoints(rank: Rank, alreadyPaid: boolean, relatedWallet: boolean) {
  return { points: rank === "intern" || alreadyPaid || relatedWallet ? 0 : PROMOTION_POINTS, pending: rank !== "intern" && !alreadyPaid && relatedWallet };
}
export function ownershipTransition(previous: number | null, next: number | null) {
  if (next === null) return "retain" as const;
  if (previous !== null && previous > 0 && next === 0) return "zero" as const;
  if ((previous === null || previous === 0) && next > 0) return "fresh" as const;
  return "sell-down-or-hold" as const;
}
export function transferredRank() { return "intern" as const; }
export function overrideAllowed(rank: Rank) { return analystOrHigher(rank); }
export function rankClimbPaused(rank: Rank, override: boolean) { return override && analystOrHigher(rank); }
export function thinkTankReset() { return { balanceUsd: PAPER_START_USD, closeAll: true, points: 0 } as const; }
export const HOLDER_BADGES = { paper: "Holder + Analyst agent", live: "Live unlock + Analyst agent" } as const;