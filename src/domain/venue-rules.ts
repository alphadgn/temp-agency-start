/**
 * Trade rules per venue and instrument, and the one sizing function every
 * strategy uses. Pure: no I/O. The values come from the venue (Kraken
 * AssetPairs, Kalshi series and market data, Robinhood's trading pairs); a
 * value the venue did not give stays null and is shown as "not stated",
 * never guessed. Where the app adds its own limit (spot is unleveraged, the
 * Kalshi perps cap), the source line says so.
 */

import { sizeSpotOrder, type PairSpec } from "./kraken";
import { sizeRobinhoodOrder, type RhTradingPair } from "./robinhood";
import { kalshiTakerFee } from "./kalshi-event-edge";

export type RulesVenue = "kraken" | "robinhood" | "kalshi";
export type RulesInstrument = "spot" | "event_contract" | "perp";

export interface VenueRules {
  readonly venue: RulesVenue;
  readonly instrument: RulesInstrument;
  /** "XBT/USDC", "BTC-USD", "KXBTCD" (series). */
  readonly symbol: string;
  /** False: the venue could not be read (or is not connected); `reason` says why and every value is null. */
  readonly available: boolean;
  readonly reason: string | null;
  /** Decimal places on the size; null = not stated. */
  readonly lotDecimals: number | null;
  /** Smallest size step (10^-lotDecimals, or the venue's increment). */
  readonly sizeStep: number | null;
  /** Smallest price step. */
  readonly priceTick: number | null;
  readonly priceDecimals: number | null;
  /** Smallest order in base units (contracts for Kalshi). */
  readonly orderMin: number | null;
  /** Smallest order value in quote currency. */
  readonly costMin: number | null;
  readonly orderMax: number | null;
  /** Fee percent per side, first tier; null = the venue did not state it. */
  readonly makerFeePct: number | null;
  readonly takerFeePct: number | null;
  /** The fee formula in words, with its source. */
  readonly feeFormula: string;
  /** Kalshi series fee multiplier (M in the formula). */
  readonly feeMultiplier: number | null;
  /** Most leverage the app uses here: 1 = none. */
  readonly leverageCap: number | null;
  /** What the venue itself offers, for context (Kraken leverage_buy max). */
  readonly venueLeverageMax: number | null;
  readonly marginMode: "none" | "isolated" | "cross" | null;
  /** Whether a protective stop is a native venue order (true) or app-managed (false). */
  readonly nativeStops: boolean | null;
  readonly stopNote: string;
  readonly source: string;
  readonly readAtMs: number | null;
  /** Kalshi: the venue's category for the series (Crypto, Commodities, Financials). */
  readonly category?: string | null;
  /** Position or order limits, or a plain note that the venue does not publish them in this data. */
  readonly limitsNote?: string | null;
  /** Links to the venue's own pages the fee text comes from. */
  readonly feeSources?: readonly string[];
}

/**
 * Robinhood's published crypto fees, quoted from its own support pages
 * (read 2026-10-25). The fee schedule table itself could not be read, so no
 * tier rates are stated here.
 */
export const ROBINHOOD_PUBLISHED_FEES = {
  apiV1:
    "No separate fee on API v1 (the version this app uses): orders go through market-maker routing and fill at the ask or bid; Robinhood Crypto receives $0.95 per $100 of order volume from its market maker, included in the spread (published as of June 15, 2026).",
  apiV2:
    "API v2 / exchange routing: fee tiers from 0.00% to 0.95% by 30-day volume; v2 API orders are charged the taker rate until maker/taker is fully rolled out. The tier table is on Robinhood's fee schedule, which this app could not read, so no tier rate is shown.",
  inSpreadPct: 0.95,
  sources: ["https://robinhood.com/us/en/support/articles/crypto-order-routing/", "https://robinhood.com/us/en/support/articles/crypto-fee-tiers/"],
} as const;

const EMPTY = {
  lotDecimals: null, sizeStep: null, priceTick: null, priceDecimals: null, orderMin: null, costMin: null, orderMax: null,
  makerFeePct: null, takerFeePct: null, feeMultiplier: null, leverageCap: null, venueLeverageMax: null, marginMode: null,
  nativeStops: null, readAtMs: null,
} as const;

export function unavailableRules(venue: RulesVenue, instrument: RulesInstrument, symbol: string, reason: string, source: string): VenueRules {
  if (venue === "robinhood") {
    // The published fee text does not depend on a key, so it shows even when not connected.
    return { venue, instrument, symbol, available: false, reason, ...EMPTY, feeFormula: `${ROBINHOOD_PUBLISHED_FEES.apiV1} ${ROBINHOOD_PUBLISHED_FEES.apiV2}`, feeSources: ROBINHOOD_PUBLISHED_FEES.sources, stopNote: "not available", source };
  }
  return { venue, instrument, symbol, available: false, reason, ...EMPTY, feeFormula: "not available", stopNote: "not available", source };
}

/** Kraken spot, from one AssetPairs entry. */
export function krakenSpotRules(spec: PairSpec & { readonly takerFeePct?: number | null; readonly makerFeePct?: number | null; readonly leverageBuyMax?: number | null; readonly feeSource?: string }, readAtMs: number): VenueRules {
  const taker = spec.takerFeePct ?? null;
  return {
    venue: "kraken",
    instrument: "spot",
    symbol: spec.canonicalId,
    available: true,
    reason: null,
    lotDecimals: spec.lotDecimals,
    sizeStep: Math.pow(10, -spec.lotDecimals),
    priceTick: spec.tickSize ?? Math.pow(10, -spec.pairDecimals),
    priceDecimals: spec.pairDecimals,
    orderMin: spec.orderMin > 0 ? spec.orderMin : null,
    costMin: spec.costMin ?? null,
    orderMax: null,
    makerFeePct: spec.makerFeePct ?? null,
    takerFeePct: taker,
    feeFormula:
      taker === null
        ? "fee = rate x notional per side; AssetPairs lists no fee schedule for this pair, so checks use the agreed 0.40% per-side estimate"
        : `fee = ${taker}% x notional per side (${spec.feeSource ?? "AssetPairs first tier"})`,
    feeMultiplier: null,
    leverageCap: 1,
    venueLeverageMax: spec.leverageBuyMax ?? null,
    marginMode: "none",
    nativeStops: true,
    stopNote: "native stop-loss and trailing-stop orders",
    source: "Kraken AssetPairs (public); spot only, the app uses no leverage",
    readAtMs,
  };
}

/** Robinhood Crypto spot, from its trading-pairs read (needs the holder's key). */
export function robinhoodSpotRules(pair: RhTradingPair, readAtMs: number): VenueRules {
  const step = pair.assetIncrement && pair.assetIncrement > 0 ? pair.assetIncrement : null;
  const tick = pair.quoteIncrement && pair.quoteIncrement > 0 ? pair.quoteIncrement : null;
  return {
    venue: "robinhood",
    instrument: "spot",
    symbol: pair.symbol,
    available: true,
    reason: null,
    lotDecimals: step ? decimalsOf(step) : null,
    sizeStep: step,
    priceTick: tick,
    priceDecimals: tick ? decimalsOf(tick) : null,
    orderMin: pair.minOrderSize,
    costMin: null,
    orderMax: pair.maxOrderSize,
    makerFeePct: null,
    takerFeePct: null,
    feeFormula: `${ROBINHOOD_PUBLISHED_FEES.apiV1} ${ROBINHOOD_PUBLISHED_FEES.apiV2}`,
    feeSources: ROBINHOOD_PUBLISHED_FEES.sources,
    feeMultiplier: null,
    leverageCap: 1,
    venueLeverageMax: null,
    marginMode: "none",
    nativeStops: false,
    stopNote: "app-managed (no stop order type is wired for Robinhood yet)",
    source: "Robinhood Crypto trading pairs (your key)",
    readAtMs,
  };
}

/** Kalshi event contracts for one series, from its series and market data. */
export function kalshiEventRules(args: { series: string; feeType: string | null; feeMultiplier: number | null; priceStep: number | null; readAtMs: number; category?: string | null; title?: string | null }): VenueRules {
  const m = args.feeMultiplier;
  return {
    venue: "kalshi",
    instrument: "event_contract",
    symbol: args.series,
    available: true,
    reason: null,
    lotDecimals: 0,
    sizeStep: 1,
    priceTick: args.priceStep,
    priceDecimals: args.priceStep ? decimalsOf(args.priceStep) : null,
    orderMin: 1,
    costMin: null,
    orderMax: null,
    makerFeePct: null,
    takerFeePct: null,
    feeFormula:
      args.feeType === "quadratic" || args.feeType === null
        ? `taker fee = ⌈${m === null || m === 1 ? "" : `${m} x `}0.07 x C x P x (1 - P)⌉, rounded up (the app rounds to $0.0001); Kalshi fee schedule${args.feeType ? `, series fee_type ${args.feeType}` : ""}`
        : `series fee_type ${args.feeType}: not the quadratic schedule; checks refuse to estimate it`,
    feeMultiplier: m,
    leverageCap: 1,
    venueLeverageMax: null,
    marginMode: "none",
    nativeStops: false,
    stopNote: "no stop-loss (prediction market): held to settlement or sold on the book; max loss = premium paid",
    source: `Kalshi series ${args.series}${args.title ? ` (${args.title})` : ""} and its open markets (public)`,
    readAtMs: args.readAtMs,
    category: args.category ?? null,
    limitsNote: "1 contract minimum, $1 notional per contract; position limits are not in Kalshi's public market data",
    feeSources: ["https://kalshi.com/docs/kalshi-fee-schedule.pdf"],
  };
}

/** Kalshi perps: the app's limits (the venue's own values are not readable without the perps API). */
export function kalshiPerpRules(symbol: string, appLeverageCap: number): VenueRules {
  return {
    ...unavailableRules("kalshi", "perp", symbol, "venue values not read: Kalshi's perps instrument data is not wired yet", "app limits only"),
    leverageCap: appLeverageCap,
    marginMode: "isolated",
    stopNote: "venue-native stop, take-profit and trailing triggers once a Kalshi order path exists (none exists yet)",
  };
}

function decimalsOf(step: number): number {
  const s = String(step);
  if (s.includes("e-")) return Number(s.split("e-")[1]);
  return s.includes(".") ? s.split(".")[1]!.length : 0;
}

export type VenueSize =
  | { readonly ok: true; readonly qty: number; readonly limitPrice: number; readonly costUsd: number; readonly feeUsd: number | null; readonly rulesLine: string }
  | { readonly ok: false; readonly reason: string };

/**
 * The one sizing function: size, rounding, minimums and the fee estimate for
 * the venue the order goes to. Kraken and Robinhood use their venue's own
 * rounding (buy limits round up so they fill, sizes round down so they never
 * over-buy); Kalshi buys whole contracts with the fee inside the stake.
 */
export function sizeVenueOrder(
  rules: VenueRules,
  args: { readonly stakeUsd: number; readonly price: number; readonly side: "buy" | "sell"; readonly spec?: PairSpec; readonly pair?: RhTradingPair; readonly feeRateEstimate?: number },
): VenueSize {
  if (!rules.available) return { ok: false, reason: rules.reason ?? `${rules.venue} rules are not available` };
  if (rules.venue === "kraken") {
    if (!args.spec) return { ok: false, reason: "Kraken pair spec missing" };
    const r = sizeSpotOrder({ stakeQuote: args.stakeUsd, price: args.price, side: args.side, spec: args.spec });
    if (!r.ok) return r;
    if (rules.costMin !== null && r.costUsd < rules.costMin) {
      return { ok: false, reason: `the venue's minimum order value on ${rules.symbol} is ${rules.costMin} and this order is ${r.costUsd.toFixed(2)}` };
    }
    const rate = rules.takerFeePct !== null ? rules.takerFeePct / 100 : args.feeRateEstimate ?? null;
    return { ok: true, qty: r.volume, limitPrice: r.limitPrice, costUsd: r.costUsd, feeUsd: rate === null ? null : r.costUsd * rate, rulesLine: rulesLine(rules) };
  }
  if (rules.venue === "robinhood") {
    if (!args.pair) return { ok: false, reason: "Robinhood pair missing" };
    const r = sizeRobinhoodOrder({ stakeUsd: args.stakeUsd, ask: args.price, pair: args.pair });
    if (!r.ok) return r;
    return { ok: true, qty: r.quantity, limitPrice: r.limitPrice, costUsd: r.costUsd, feeUsd: 0, rulesLine: rulesLine(rules) };
  }
  // Kalshi event contracts: whole contracts at a cent price; the fee comes out of the stake.
  if (rules.instrument !== "event_contract") return { ok: false, reason: `${rules.symbol}: sizing for ${rules.instrument} is not available` };
  const tick = rules.priceTick ?? 0.01;
  const price = Number((Math.ceil(args.price / tick - 1e-9) * tick).toFixed(decimalsOf(tick)));
  if (!(price > 0 && price < 1)) return { ok: false, reason: "a contract price must be between 0 and 1 dollar" };
  const perContract = price + kalshiTakerFee(price, 1, rules.feeMultiplier ?? 1);
  let contracts = Math.floor(args.stakeUsd / perContract + 1e-9);
  while (contracts > 0 && contracts * price + kalshiTakerFee(price, contracts, rules.feeMultiplier ?? 1) > args.stakeUsd + 1e-9) contracts -= 1;
  if (contracts < (rules.orderMin ?? 1)) return { ok: false, reason: `a stake of $${args.stakeUsd.toFixed(2)} buys less than one contract at ${price.toFixed(2)} plus fee` };
  const fee = kalshiTakerFee(price, contracts, rules.feeMultiplier ?? 1);
  return { ok: true, qty: contracts, limitPrice: price, costUsd: contracts * price, feeUsd: fee, rulesLine: rulesLine(rules) };
}

/** One line naming the rules a size used, for checklists and strategy pages. */
export function rulesLine(r: VenueRules): string {
  if (!r.available) return `${r.venue} ${r.symbol}: ${r.reason}`;
  const parts = [
    `${r.venue} ${r.symbol}`,
    r.sizeStep !== null ? `size step ${r.sizeStep}` : "size step not stated",
    r.priceTick !== null ? `tick ${r.priceTick}` : "tick not stated",
    r.orderMin !== null ? `min ${r.orderMin}` : "no stated minimum",
    r.costMin !== null ? `min value ${r.costMin}` : null,
    r.takerFeePct !== null ? `taker ${r.takerFeePct}%` : null,
  ].filter(Boolean);
  return parts.join(", ");
}
