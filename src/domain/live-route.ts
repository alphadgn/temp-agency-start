/**
 * Live trading route (wireframe v5). Pure: no I/O, no clock.
 * Three modes: Kraken, Robinhood, or the holder's own wallet ("User strategy").
 * Wallet mode picks a chain, then a trading type. Options hand off to
 * Robinhood, futures hand off to Kraken; wallet perps are blocked for US users.
 */
import { closePoints, nyDay } from "@/domain/holder-policy";
import type { TradingState } from "@/domain/kill-switch";
import { samePair } from "@/domain/kraken";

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

/** A recorded live close already attributed to the TEMP that placed it. Net is after fees. */
export interface AttributedLiveClose {
  readonly id: string;
  readonly tokenId: number;
  readonly userId: string;
  readonly netUsd: number;
  readonly closedAtMs: number;
  readonly forced: boolean;
  readonly holder: boolean;
}

/** One closed live position. Fills supply the net; this row supplies the TEMP. */
export interface LivePositionForXp {
  readonly id: string;
  readonly tokenId: number;
  readonly userId: string;
  readonly pair: string;
  readonly symbol: string;
  readonly openedAtMs: number;
  readonly closedAtMs: number;
  readonly closeReason: string | null;
}

/** One live fill whose realised USD is already net of entry and exit fees. */
export interface LiveFillForXp {
  readonly tokenId: number;
  readonly userId: string;
  readonly symbol: string;
  readonly filledAtMs: number;
  readonly realisedUsd: number;
}

const FILL_MATCH_TOLERANCE_MS = 5 * 60_000;

/** Zero-holdings liquidation never scores. A stop, target, or max-hold exit is not forced. */
export function isForcedLiveClose(reason: string | null): boolean {
  return !!reason && /zero[- ]holdings|liquidat/i.test(reason);
}

function marketsMatch(position: LivePositionForXp, symbol: string): boolean {
  return samePair(position.symbol, symbol) || samePair(position.pair, symbol);
}

/**
 * Attribute each fill's fee-net realised USD to the one position it closed.
 * A fill that matches two positions is left out, so the same dollars cannot score twice.
 * A position with no matched fill is omitted: its net after fees is not known.
 */
export function attributedLiveCloses(
  positions: readonly LivePositionForXp[],
  fills: readonly LiveFillForXp[],
): AttributedLiveClose[] {
  const assigned = new Map<string, number>();
  for (const fill of fills) {
    if (!Number.isFinite(fill.realisedUsd) || !Number.isFinite(fill.filledAtMs)) continue;
    const matches = positions.filter(
      (position) =>
        position.userId === fill.userId &&
        position.tokenId === fill.tokenId &&
        marketsMatch(position, fill.symbol) &&
        position.openedAtMs <= fill.filledAtMs + FILL_MATCH_TOLERANCE_MS &&
        position.closedAtMs >= fill.filledAtMs - FILL_MATCH_TOLERANCE_MS,
    );
    if (matches.length !== 1) continue;
    const id = matches[0]!.id;
    assigned.set(id, (assigned.get(id) ?? 0) + fill.realisedUsd);
  }
  const closes: AttributedLiveClose[] = [];
  for (const position of positions) {
    const netUsd = assigned.get(position.id);
    if (netUsd === undefined || !Number.isFinite(netUsd) || !Number.isFinite(position.closedAtMs)) continue;
    closes.push({
      id: position.id,
      tokenId: position.tokenId,
      userId: position.userId,
      netUsd,
      closedAtMs: position.closedAtMs,
      forced: isForcedLiveClose(position.closeReason),
      holder: true,
    });
  }
  return closes;
}

/** Points for each close. The 20-a-day cap is per holder per New York day, same as the account boards. */
export function liveClosePoints(closes: readonly AttributedLiveClose[]): Map<string, number> {
  const ordered = [...closes].sort((a, b) => a.closedAtMs - b.closedAtMs || a.id.localeCompare(b.id));
  const daily = new Map<string, number>();
  const points = new Map<string, number>();
  for (const close of ordered) {
    const key = `${close.userId}|${nyDay(close.closedAtMs)}`;
    const count = daily.get(key) ?? 0;
    const award = closePoints({
      netUsd: close.netUsd,
      dailyCount: count,
      forced: close.forced,
      holder: close.holder,
    });
    points.set(close.id, award);
    if (award > 0) daily.set(key, count + 1);
  }
  return points;
}

/**
 * Live XP for one TEMP from its qualifying live closes.
 * Setup and placement are not closes and score nothing.
 */
export function liveXpFor(closes: readonly AttributedLiveClose[], tokenId: number): number {
  const points = liveClosePoints(closes);
  let total = 0;
  for (const close of closes) {
    if (close.tokenId === tokenId) total += points.get(close.id) ?? 0;
  }
  return total;
}
