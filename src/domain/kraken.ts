/**
 * Kraken spot, the pure part. No I/O, no clock read, no credential.
 *
 * Spot only. There is no leverage, no margin, no futures and no perpetual in
 * this file or anywhere downstream of it, and the reason matters: without
 * leverage the sentence in the approval email: "the most this can lose is
 * exactly what it cost": is a fact rather than an estimate.
 */

/* --------------------------------------------------------- pair canonicals */

/**
 * Kraken calls Bitcoin XBT. `BTC/USD`, `btcusd`, `XXBTZUSD` and `XBT-USD` are
 * one market, and the permission check must never be able to disagree with the
 * fills, so everything: allowlist, proposal, order, reconciliation: goes
 * through this one grammar.
 */
const ASSET_ALIASES: Readonly<Record<string, string>> = {
  BTC: "XBT",
  XBT: "XBT",
  XXBT: "XBT",
  XETH: "ETH",
  ETH: "ETH",
  XDG: "XDG",
  DOGE: "XDG",
  ZUSD: "USD",
  USD: "USD",
  ZEUR: "EUR",
  EUR: "EUR",
  ZGBP: "GBP",
  GBP: "GBP",
  USDT: "USDT",
  USDC: "USDC",
  XXRP: "XRP",
  XRP: "XRP",
  XLTC: "LTC",
  LTC: "LTC",
  SOL: "SOL",
};

const QUOTES = ["USD", "USDT", "USDC", "EUR", "GBP", "XBT", "ETH"] as const;

function canonAsset(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return ASSET_ALIASES[upper] ?? upper;
}

export interface CanonicalPair {
  readonly base: string;
  readonly quote: string;
  /** The one spelling everything else in the app uses: `XBT/USD`. */
  readonly id: string;
}

/**
 * Parse any of the spellings a holder or the venue might use. Returns null
 * when the text is not a pair: never a guess.
 */
export function canonicalPair(raw: string): CanonicalPair | null {
  const text = raw.trim().toUpperCase().replace(/\s+/g, "");
  if (text.length === 0) return null;

  const split = text.split(/[/\-_:]/).filter((p) => p.length > 0);
  if (split.length === 2) {
    const base = canonAsset(split[0]!);
    const quote = canonAsset(split[1]!);
    if (base.length < 2 || quote.length < 2) return null;
    return { base, quote, id: `${base}/${quote}` };
  }
  if (split.length !== 1) return null;

  // Unseparated: XXBTZUSD, BTCUSD, ETHUSDT. Peel a known quote off the end.
  const joined = split[0]!;
  for (const suffix of ["ZUSD", "ZEUR", "ZGBP", ...QUOTES]) {
    if (!joined.endsWith(suffix) || joined.length <= suffix.length) continue;
    const base = canonAsset(joined.slice(0, joined.length - suffix.length));
    const quote = canonAsset(suffix);
    if (base.length < 2) continue;
    return { base, quote, id: `${base}/${quote}` };
  }
  return null;
}

export function samePair(a: string, b: string): boolean {
  const left = canonicalPair(a);
  const right = canonicalPair(b);
  return left !== null && right !== null && left.id === right.id;
}

/* ------------------------------------------------------------- allowlist */

/**
 * The allowlist. `null` and `[]` are different things and the UI must never
 * conflate them:
 *
 *   null → no restriction was set. Every pair the venue lists is in scope.
 *   []   → a restriction was set and it permits nothing. Everything is refused.
 *
 * An absent restriction and a restriction of nothing are not the same, and
 * collapsing them is how an account ends up trading a pair nobody allowed.
 */
export type PairAllowlist = readonly string[] | null;

export type AllowlistVerdict =
  | { readonly allowed: true; readonly detail: string }
  | { readonly allowed: false; readonly detail: string };

export function allowlistPermits(list: PairAllowlist, pair: string): AllowlistVerdict {
  const canon = canonicalPair(pair);
  if (canon === null) {
    return { allowed: false, detail: `${pair} is not a pair this app can read` };
  }
  if (list === null) {
    return { allowed: true, detail: "no pair restriction is set on this account" };
  }
  if (list.length === 0) {
    return {
      allowed: false,
      detail:
        "a pair restriction is set and it permits nothing: that is not the same as having no restriction",
    };
  }
  const hit = list.some((entry) => samePair(entry, canon.id));
  return hit
    ? { allowed: true, detail: `${canon.id} is on the allowlist` }
    : { allowed: false, detail: `${canon.id} is not on the allowlist for this account` };
}

export function describeAllowlist(list: PairAllowlist): string {
  if (list === null) return "No pair restriction is set: every pair Kraken lists is in scope.";
  if (list.length === 0)
    return "A pair restriction is set and it lists nothing, so every pair is refused.";
  return `Restricted to ${list.map((p) => canonicalPair(p)?.id ?? p).join(", ")}.`;
}

/* ------------------------------------------------- venue size and precision */

/** The parts of an AssetPairs entry an order has to respect. */
export interface PairSpec {
  /** Kraken's own name for the pair, e.g. `XXBTZUSD`. Sent on the order. */
  readonly krakenName: string;
  readonly canonicalId: string;
  /** Decimal places allowed on the price. */
  readonly pairDecimals: number;
  /** Decimal places allowed on the volume. */
  readonly lotDecimals: number;
  /** Smallest order the venue accepts, in base units. */
  readonly orderMin: number;
  /** Smallest price increment, when the venue states one. */
  readonly tickSize: number | null;
  /** Smallest order value in quote units (Kraken `costmin`), when stated. */
  readonly costMin?: number | null;
  /** First-tier taker fee, percent per side (AssetPairs `fees`), when stated. */
  readonly takerFeePct?: number | null;
  /** First-tier maker fee, percent per side (AssetPairs `fees_maker`), when stated. */
  readonly makerFeePct?: number | null;
  /** Most margin leverage Kraken offers on buys (AssetPairs `leverage_buy`); the app never uses it. */
  readonly leverageBuyMax?: number | null;
  readonly quote: string;
  readonly base: string;
}

function stepOf(decimals: number): number {
  return Math.pow(10, -decimals);
}

/**
 * Round a limit price to something the venue will accept, in the direction
 * that lets the order actually fill: a buy limit rounds UP, a sell limit
 * rounds DOWN. Rounding the other way is "in the holder's favour" only until
 * it means the order never trades at all.
 */
export function roundLimitPrice(price: number, side: "buy" | "sell", spec: PairSpec): number {
  const step = spec.tickSize !== null && spec.tickSize > 0 ? spec.tickSize : stepOf(spec.pairDecimals);
  const ticks = price / step;
  const rounded = side === "buy" ? Math.ceil(ticks - 1e-9) : Math.floor(ticks + 1e-9);
  return Number((rounded * step).toFixed(spec.pairDecimals));
}

/** Volume always rounds DOWN: never buy more than the stake pays for. */
export function roundVolume(volume: number, spec: PairSpec): number {
  const factor = Math.pow(10, spec.lotDecimals);
  return Math.floor(volume * factor + 1e-9) / factor;
}

export type SizeResult =
  | { readonly ok: true; readonly volume: number; readonly limitPrice: number; readonly costUsd: number }
  | { readonly ok: false; readonly reason: string };

/** Turn a dollar stake into a volume the venue will accept, or say why not. */
export function sizeSpotOrder(args: {
  stakeQuote: number;
  price: number;
  side: "buy" | "sell";
  spec: PairSpec;
}): SizeResult {
  const limitPrice = roundLimitPrice(args.price, args.side, args.spec);
  if (!(limitPrice > 0)) return { ok: false, reason: "the venue price rounded to zero" };
  const volume = roundVolume(args.stakeQuote / limitPrice, args.spec);
  if (!(volume > 0)) {
    return {
      ok: false,
      reason: `a stake of ${args.stakeQuote.toFixed(2)} ${args.spec.quote} buys less than one lot step of ${args.spec.base}`,
    };
  }
  if (volume < args.spec.orderMin) {
    return {
      ok: false,
      reason: `the venue's minimum order on ${args.spec.canonicalId} is ${args.spec.orderMin} ${args.spec.base} and this stake buys only ${volume}`,
    };
  }
  return { ok: true, volume, limitPrice, costUsd: volume * limitPrice };
}

/* ------------------------------------------------------------- the model */

/**
 * The spot model. A prediction market is priced from spot, vol and time; spot
 * has no expiry, so it is priced against its own recent history instead.
 *
 * Fair value is the mean of the last `MEAN_BARS` closes. Edge is the gap
 * between that mean and what it actually costs to buy right now, stated as a
 * percentage of the cost: one point is one percent of the notional, which is
 * the same unit the Polymarket path uses (one point of a one-dollar payoff).
 *
 * A gap that is small next to the pair's own realised volatility is noise, not
 * an edge, so the model reports it and the caller refuses it.
 */
export const MEAN_BARS = 20;
/** Above this many points, the gap is a data fault rather than a discovery. */
export const MAX_PLAUSIBLE_SPOT_POINTS = 10;

export interface SpotAssessment {
  readonly pair: string;
  readonly side: "buy";
  /** Mean of the last MEAN_BARS closes, in quote currency. */
  readonly fairValue: number;
  /** What it costs to buy one unit right now: the ask, crossed. */
  readonly costPrice: number;
  readonly midPrice: number;
  /** Annualised realised volatility from the same candles. */
  readonly sigma: number | null;
  /** (fair - cost) / cost, in points of a percent. */
  readonly edgePoints: number;
  /** The gap measured in standard deviations of one bar. */
  readonly zScore: number | null;
  /** |z| < 1: the gap is inside one bar's noise. Recorded, never a pre-pricing drop. */
  readonly insideNoise: boolean;
  readonly rationale: string;
}

export type SpotAssessmentResult =
  | { readonly ok: true; readonly assessment: SpotAssessment }
  | { readonly ok: false; readonly code: SpotRefusal; readonly reason: string };

export type SpotRefusal =
  | "no_feed"
  | "no_book"
  | "one_sided_book"
  | "lookback_too_short"
  | "implausible_edge"
  | "noise";

export const SPOT_REFUSAL_LABEL: Record<SpotRefusal, string> = {
  no_feed: "no candle series for the pair",
  no_book: "no order book at the venue",
  one_sided_book: "one-sided book: a single side is not a market",
  lookback_too_short: `fewer than ${MEAN_BARS} closes, so the mean is not supported by the data`,
  implausible_edge: `gap above ${MAX_PLAUSIBLE_SPOT_POINTS} points: treated as a measurement fault, not a find`,
  noise: "the gap is inside one standard deviation of the pair's own noise",
};

export function assessSpot(args: {
  pair: string;
  bid: number | null;
  ask: number | null;
  closes: readonly number[];
  /** Annualised realised volatility, from the caller's own estimator. */
  sigma: number | null;
  /** Bars a year for the candle series the closes came from. */
  barsPerYear: number;
  /** Closes the mean averages; absent = MEAN_BARS (20). */
  meanBars?: number;
}): SpotAssessmentResult {
  const { pair, bid, ask, closes, sigma, barsPerYear } = args;
  const meanBars = args.meanBars ?? MEAN_BARS;

  if (bid === null || ask === null || !(bid > 0) || !(ask > 0)) {
    return { ok: false, code: "no_book", reason: SPOT_REFUSAL_LABEL.no_book };
  }
  if (ask <= bid) {
    return { ok: false, code: "one_sided_book", reason: SPOT_REFUSAL_LABEL.one_sided_book };
  }
  if (closes.length < meanBars) {
    return { ok: false, code: "lookback_too_short", reason: `fewer than ${meanBars} closes, so the mean is not supported by the data` };
  }

  const window = closes.slice(-meanBars);
  const fairValue = window.reduce((s, c) => s + c, 0) / window.length;
  const costPrice = ask;
  const midPrice = (bid + ask) / 2;
  const edgePoints = ((fairValue - costPrice) / costPrice) * 100;

  if (Math.abs(edgePoints) > MAX_PLAUSIBLE_SPOT_POINTS) {
    return { ok: false, code: "implausible_edge", reason: SPOT_REFUSAL_LABEL.implausible_edge };
  }

  // One bar's worth of movement, from the same series the mean came from.
  const perBar = sigma !== null && barsPerYear > 0 ? sigma / Math.sqrt(barsPerYear) : null;
  const zScore = perBar !== null && perBar > 0 ? edgePoints / 100 / perBar : null;

  // A gap smaller than one bar's own movement is noise. It is recorded on the
  // assessment, never used to drop the pair before pricing: the armed
  // strategy's own spot edge floor decides whether the gap is a trade.
  const insideNoise = zScore !== null && Math.abs(zScore) < 1;

  return {
    ok: true,
    assessment: {
      pair,
      side: "buy",
      fairValue,
      costPrice,
      midPrice,
      sigma,
      edgePoints,
      zScore,
      insideNoise,
      rationale:
        `the last ${meanBars} closes average ${fairValue.toFixed(2)}; it costs ${costPrice.toFixed(2)} to buy now, ` +
        `a gap of ${edgePoints.toFixed(2)} points` +
        (zScore !== null ? ` and ${zScore.toFixed(2)} standard deviations of one bar${insideNoise ? " (inside one bar's noise)" : ""}` : " (no volatility estimate)"),
    },
  };
}
