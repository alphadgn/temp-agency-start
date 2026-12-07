/**
 * Live trading route (wireframe v5). Pure: no I/O, no clock.
 * Three modes: Kraken, Robinhood, or the holder's own wallet ("User strategy").
 * Wallet mode picks a chain, then a trading type. Options hand off to
 * Robinhood, futures hand off to Kraken; wallet perps are blocked for US users.
 */
import type { TradingState } from "@/domain/kill-switch";
import { CLOSE_POINTS, closePoints, nyDay } from "@/domain/holder-policy";

export type LiveMode = "kraken" | "robinhood" | "wallet";
export type WalletChain = "robinhood_chain" | "ethereum" | "base" | "arbitrum";
export type WalletTradingType = "spot" | "margin" | "options" | "futures" | "perpetuals";
export type LiveRoute = "kraken" | "robinhood" | "wallet_spot" | "wallet_margin" | "handoff_robinhood" | "handoff_kraken" | "blocked_us_perps";

export const LIVE_MAX_LEVERAGE = 5;
/** Live trading turned on by the owner (2026-11-13); every gate, cap and the kill switch still apply. */
export const LIVE_ROUTE_ACTIVE = true;

export const WALLET_CHAINS: readonly { id: WalletChain; label: string; chainId: number }[] = [
  { id: "robinhood_chain", label: "Robinhood Chain", chainId: 4663 },
  { id: "ethereum", label: "Ethereum", chainId: 1 },
  { id: "base", label: "Base", chainId: 8453 },
  { id: "arbitrum", label: "Arbitrum", chainId: 42161 },
];
export const MARGIN_CHAINS: readonly WalletChain[] = ["robinhood_chain", "ethereum", "base", "arbitrum"];
export const US_CODES: readonly string[] = ["US", "PR", "GU", "VI", "AS", "MP", "UM"];
export const PERPS_MODE = "kraken" as const;
export const PERPS_VENUE_LABEL = "Kraken Derivatives US perps via Kraken API";

/** Wallet remains visible for its location refusal, never as an execution venue. */
export function modesForType(type: WalletTradingType): readonly LiveMode[] {
  if (type === "perpetuals") return [PERPS_MODE, "wallet"];
  if (type === "options" || type === "futures") return ["wallet"];
  return ["wallet", "kraken", "robinhood"];
}

export function isUsLocation(country: string | null | undefined): boolean {
  return !!country && US_CODES.includes(country.trim().toUpperCase());
}

export function routeFor(mode: LiveMode, type?: WalletTradingType | null): LiveRoute | null {
  if (type === "perpetuals" && mode === "robinhood") return null;
  if (mode === "kraken") return "kraken";
  if (mode === "robinhood") return "robinhood";
  switch (type) {
    case "spot": return "wallet_spot";
    case "margin": return "wallet_margin";
    case "options": return "handoff_robinhood";
    case "futures": return "handoff_kraken";
    case "perpetuals": return "blocked_us_perps";
    default: return null;
  }
}

export function isHandoff(route: LiveRoute): boolean {
  return route === "handoff_robinhood" || route === "handoff_kraken";
}

/** The leverage ceiling the app applies; null means only venue limits apply. */
export function leverageCeiling(route: LiveRoute): number | null {
  return isHandoff(route) ? null : LIVE_MAX_LEVERAGE;
}

export interface LiveRouteRequest {
  mode: LiveMode;
  chain?: WalletChain | null | undefined;
  type?: WalletTradingType | null | undefined;
  leverage: number;
  country: string | null;
  tradingState: TradingState;
}
export interface LiveRouteDecision { route: LiveRoute | null; allowed: boolean; reasons: string[] }

export function evaluateLiveRoute(r: LiveRouteRequest): LiveRouteDecision {
  const reasons: string[] = [];
  if (r.mode === "wallet" && !r.chain) reasons.push("Pick a chain first.");
  const route = routeFor(r.mode, r.type);
  if (!route) return { route: null, allowed: false, reasons: [...reasons, r.type === "perpetuals" ? "Perpetuals use Kraken only. Robinhood has no perpetuals API/MCP." : "Pick a trading type first."] };
  if (route === "wallet_margin" && r.chain && !MARGIN_CHAINS.includes(r.chain))
    reasons.push("Wallet margin borrows on Robinhood Chain, Ethereum, Base or Arbitrum only.");
  if (!Number.isFinite(r.leverage) || r.leverage < 1) reasons.push("Leverage must be at least 1x.");
  const cap = leverageCeiling(route);
  if (cap !== null && r.leverage > cap) reasons.push(`Leverage ${r.leverage}x is above the ${cap}x limit for this route.`);
  if (!r.country) reasons.push("Location unknown: set your country before trading live.");
  if (route === "blocked_us_perps" && (isUsLocation(r.country) || !r.country))
    reasons.push("Wallet perpetuals are blocked for US users (US and territories).");
  else if (route === "blocked_us_perps") reasons.push("Perpetuals use Kraken only. Select Kraken trading.");
  if (r.tradingState !== "running") reasons.push(`Kill switch: trading is ${r.tradingState}.`);
  return { route, allowed: reasons.length === 0, reasons };
}

/**
 * One closed live trade already attributed to the TEMP that placed it.
 * `netUsd` is net after fees. Forced zero-holdings closes never score.
 */
export interface TempLiveClose {
  readonly tokenId: number;
  readonly netUsd: number;
  readonly closedAtMs: number;
  readonly forced: boolean;
}

export interface ScoredTempLiveClose extends TempLiveClose {
  readonly id: string;
  readonly nyDay: string;
  readonly liveXp: number;
}

/** Same account-board rule: $5 net after fees, 100 points, 20 scoring closes per New York day. */
export const LIVE_XP_PER_CLOSE = CLOSE_POINTS;

const FORCED_LIVE_CLOSE = new Set(["zero_holdings", "forced", "liquidation", "weekly_research_reset"]);

export function isForcedLiveClose(closeReason: string | null | undefined): boolean {
  if (!closeReason) return false;
  const reason = closeReason.trim().toLowerCase();
  return FORCED_LIVE_CLOSE.has(reason) || reason.startsWith("zero_holdings");
}

/**
 * Score each TEMP's own closes. The daily cap is per TEMP, in close order.
 * A close under $5 or a forced close scores 0 and does not use a daily slot.
 * Setup and placement are not inputs: they earn nothing.
 */
export function scoreLiveCloses(closes: readonly (TempLiveClose & { readonly id: string })[]): ScoredTempLiveClose[] {
  const byToken = new Map<number, (TempLiveClose & { id: string })[]>();
  for (const close of closes) {
    if (!Number.isInteger(close.tokenId) || close.tokenId < 1 || close.tokenId > 2222) continue;
    const rows = byToken.get(close.tokenId) ?? [];
    rows.push(close);
    byToken.set(close.tokenId, rows);
  }
  const scored: ScoredTempLiveClose[] = [];
  for (const [tokenId, rows] of byToken) {
    const ordered = rows.slice().sort((a, b) => a.closedAtMs - b.closedAtMs || a.id.localeCompare(b.id));
    const used = new Map<string, number>();
    for (const close of ordered) {
      if (!Number.isFinite(close.closedAtMs)) continue;
      const day = nyDay(close.closedAtMs);
      const dailyCount = used.get(day) ?? 0;
      const liveXp = closePoints({ netUsd: close.netUsd, dailyCount, forced: close.forced, holder: true });
      if (liveXp > 0) used.set(day, dailyCount + 1);
      scored.push({ ...close, tokenId, nyDay: day, liveXp });
    }
  }
  return scored;
}

/** Live XP for one TEMP. An empty list, including a route check, is 0. */
export function liveXpFor(closes: readonly TempLiveClose[], tokenId: number): number {
  return scoreLiveCloses(closes.map((close, index) => ({ ...close, id: `${close.closedAtMs}:${index}` })))
    .filter((row) => row.tokenId === tokenId)
    .reduce((sum, row) => sum + row.liveXp, 0);
}
