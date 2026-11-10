/**
 * Hire "Rules to work to" for non-spot styles, bound to the v5 venues.
 * Routing and leverage ceilings come only from live-route.ts.
 */
import {
  MARGIN_CHAINS, WALLET_CHAINS, leverageCeiling, routeFor, isUsLocation,
  type LiveMode, type LiveRoute, type WalletChain, type WalletTradingType,
} from "@/domain/live-route";

export type NonSpotStyle = "perps" | "margin" | "futures" | "options";

export interface StyleRules {
  style: NonSpotStyle;
  mode: LiveMode;
  chain: WalletChain | null;
  leverage: number;
  stakeUsd: number;
  dailyCapUsd: number;
  stopLossPct: number;
  takeProfitPct: number | null;
  /** perps */ fundingGuardPct?: number; liquidationBufferPct?: number;
  /** margin */ borrowLimitUsd?: number;
  /** futures */ expiry?: "nearest" | "next" | "quarterly";
  /** options */ maxPremiumUsd?: number; maxDaysToExpiry?: number; maxAbsDelta?: number; optionsApproved?: boolean;
}

export const STYLE_TYPE: Record<NonSpotStyle, WalletTradingType> = {
  perps: "perpetuals", margin: "margin", futures: "futures", options: "options",
};

/** Venue modes a style may use (v5). Futures and options are wallet-mode handoffs. */
export const STYLE_MODES: Record<NonSpotStyle, readonly LiveMode[]> = {
  perps: ["kraken", "robinhood", "wallet"],
  margin: ["wallet", "kraken", "robinhood"],
  futures: ["wallet"],
  options: ["wallet"],
};

export function styleRoute(r: Pick<StyleRules, "style" | "mode">): LiveRoute | null {
  return routeFor(r.mode, STYLE_TYPE[r.style]);
}

export function venueLabel(r: Pick<StyleRules, "style" | "mode">): string {
  const route = styleRoute(r);
  switch (route) {
    case "kraken": return "Kraken";
    case "robinhood": return "Robinhood";
    case "wallet_margin": return "Your wallet: collateral-backed borrowing (Aave-style)";
    case "handoff_robinhood": return "Robinhood options (stock, ETF, index)";
    case "handoff_kraken": return "Kraken Derivatives US (dated crypto and CME futures)";
    case "blocked_us_perps": return "Your wallet: perpetuals (not available in the US)";
    default: return "Unknown";
  }
}

export function defaultStyleRules(style: NonSpotStyle): StyleRules {
  const base = { style, mode: (STYLE_MODES[style][0] ?? "wallet") as LiveMode, chain: null as WalletChain | null, leverage: 1, stakeUsd: 10, dailyCapUsd: 50, stopLossPct: 3.5, takeProfitPct: 7 };
  if (style === "perps") return { ...base, fundingGuardPct: 0.05, liquidationBufferPct: 20 };
  if (style === "margin") return { ...base, chain: "base", borrowLimitUsd: 50 };
  if (style === "futures") return { ...base, chain: "ethereum", expiry: "nearest" };
  return { ...base, chain: "ethereum", maxPremiumUsd: 10, maxDaysToExpiry: 30, maxAbsDelta: 0.5, optionsApproved: false };
}

const pos = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n > 0;

export function styleRulesProblem(r: StyleRules, country: string | null = null): string | null {
  if (!STYLE_MODES[r.style].includes(r.mode)) return "This trading style does not use that venue.";
  const route = styleRoute(r);
  if (!route) return "Pick a venue first.";
  if (r.mode === "wallet" && !r.chain) return "Pick a chain first.";
  if (r.chain && !WALLET_CHAINS.some((c) => c.id === r.chain)) return "Unknown chain.";
  if (route === "wallet_margin" && r.chain && !MARGIN_CHAINS.includes(r.chain))
    return "Wallet margin borrows on Ethereum, Base or Arbitrum only.";
  if (route === "blocked_us_perps" && (!country || isUsLocation(country)))
    return "Wallet perpetuals are blocked for US users (US and territories).";
  if (!Number.isFinite(r.leverage) || r.leverage < 1) return "Leverage must be at least 1x.";
  const cap = leverageCeiling(route);
  if (cap !== null && r.leverage > cap) return `Leverage ${r.leverage}x is above the ${cap}x limit for this route.`;
  if (!pos(r.stakeUsd) || !pos(r.dailyCapUsd)) return "Stake and daily cap must be above $0.";
  if (r.dailyCapUsd < r.stakeUsd) return "Daily cap must be at least one stake.";
  if (!pos(r.stopLossPct) || r.stopLossPct >= 100) return "Stop-loss must be between 0% and 100%.";
  if (r.takeProfitPct !== null && !pos(r.takeProfitPct)) return "Take-profit must be above 0%.";
  if (r.style === "options") {
    if (!r.optionsApproved) return "Robinhood options approval is required.";
    if (!pos(r.maxPremiumUsd) || !pos(r.maxDaysToExpiry)) return "Premium cap and days to expiry must be above 0.";
    if (!pos(r.maxAbsDelta) || (r.maxAbsDelta ?? 0) > 1) return "Delta must be between 0 and 1.";
  }
  if (r.style === "margin" && route === "wallet_margin" && !pos(r.borrowLimitUsd)) return "Borrowing limit must be above $0.";
  if (r.style === "perps" && !pos(r.liquidationBufferPct)) return "Liquidation buffer must be above 0%.";
  return null;
}
