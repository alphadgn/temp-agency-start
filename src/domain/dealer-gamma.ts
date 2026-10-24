/**
 * ESTIMATED dealer gamma exposure (GEX) from Deribit public options data.
 * Pure: no I/O, no clock (the caller passes `nowMs`).
 *
 * Method, stated so the UI can show it:
 * - Who holds the options is not public. We ASSUME the standard convention
 *   that dealers are short calls and long puts (customers buy calls and
 *   puts... and dealers sell calls, buy puts). The sign convention is a
 *   setting so the assumption is explicit, never hidden.
 * - Gamma per option is Black-76 with r = 0, from Deribit's mark IV and the
 *   option's own underlying (futures) price, or taken from Deribit's ticker
 *   greeks when supplied.
 * - GEX (USD per 1% move) = gamma × open interest × contract size × spot² × 0.01.
 *   Deribit BTC and ETH options have a contract size of 1 coin.
 * - Regime: |net| / gross below the neutral band is neutral; otherwise the
 *   sign of the net. No usable options = unknown.
 */

export type Regime = "positive" | "negative" | "neutral" | "unknown";
export type SignConvention = "dealer_short_calls_long_puts" | "dealer_long_calls_short_puts";

export interface OptionRow {
  readonly instrument: string;
  readonly openInterest: number;
  /** Deribit mark IV in percent, e.g. 52.3. */
  readonly markIv: number | null;
  readonly underlyingPrice: number | null;
  /** Deribit ticker greeks.gamma when read; used in preference to the Black-76 estimate. */
  readonly gamma?: number | null;
}

export interface ParsedOption {
  readonly currency: string;
  readonly expiryMs: number;
  readonly strike: number;
  readonly type: "call" | "put";
}

const MONTHS: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };

/** "BTC-27NOV26-73000-P" → BTC, 27 Nov 2026 08:00 UTC, 73000, put. Deribit options expire at 08:00 UTC. */
export function parseOptionName(name: string): ParsedOption | null {
  const m = /^([A-Z]+)-(\d{1,2})([A-Z]{3})(\d{2})-(\d+(?:d\d+)?)-([CP])$/.exec(name);
  if (!m) return null;
  const month = MONTHS[m[3]!];
  if (month === undefined) return null;
  const strike = Number(m[5]!.replace("d", "."));
  if (!(strike > 0)) return null;
  return { currency: m[1]!, expiryMs: Date.UTC(2000 + Number(m[4]), month, Number(m[2]), 8), strike, type: m[6] === "C" ? "call" : "put" };
}

const YEAR_MS = 365 * 86_400_000;
const phi = (x: number) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);

/** Black-76 gamma with r = 0: φ(d1) / (F σ √T). */
export function black76Gamma(F: number, K: number, T: number, sigma: number): number | null {
  if (!(F > 0) || !(K > 0) || !(T > 0) || !(sigma > 0)) return null;
  const sq = sigma * Math.sqrt(T);
  const d1 = (Math.log(F / K) + 0.5 * sigma * sigma * T) / sq;
  return phi(d1) / (F * sq);
}

export interface StrikeGex {
  readonly strike: number;
  readonly net: number;
  readonly call: number;
  readonly put: number;
}

export interface GexLevel {
  readonly price: number;
  readonly kind: "strike" | "call_wall" | "put_wall" | "zero_gamma";
  readonly gex: number | null;
}

export interface GexResult {
  readonly totalGex: number;
  readonly grossGex: number;
  readonly regime: Regime;
  readonly callWall: number | null;
  readonly putWall: number | null;
  readonly zeroGamma: number | null;
  readonly strikes: readonly StrikeGex[];
  readonly levels: readonly GexLevel[];
  readonly used: number;
  readonly skipped: number;
  readonly method: Readonly<Record<string, string | number>>;
}

export const CONTRACT_SIZE = 1;

interface Leg { strike: number; type: "call" | "put"; oi: number; F: number; T: number; sigma: number | null; gamma: number | null }

function signOf(type: "call" | "put", conv: SignConvention): number {
  if (conv === "dealer_short_calls_long_puts") return type === "call" ? -1 : 1;
  return type === "call" ? 1 : -1;
}

function legGex(leg: Leg, spot: number, conv: SignConvention, shift = 1): number {
  // A shifted spot re-prices gamma at the moved forward (zero-gamma sweep); otherwise use the read gamma.
  const g = shift === 1 && leg.gamma !== null ? leg.gamma : leg.sigma === null ? null : black76Gamma(leg.F * shift, leg.strike, leg.T, leg.sigma);
  if (g === null) return 0;
  const s = spot * shift;
  return signOf(leg.type, conv) * g * leg.oi * CONTRACT_SIZE * s * s * 0.01;
}

export function computeGex(args: {
  readonly options: readonly OptionRow[];
  readonly indexPrice: number;
  readonly nowMs: number;
  readonly convention: SignConvention;
  /** Neutral band as a percentage of gross GEX, e.g. 10. */
  readonly neutralBandPct: number;
  readonly topStrikes: number;
}): GexResult {
  const legs: Leg[] = [];
  let skipped = 0;
  for (const o of args.options) {
    const p = parseOptionName(o.instrument);
    const T = p ? (p.expiryMs - args.nowMs) / YEAR_MS : 0;
    const F = o.underlyingPrice !== null && o.underlyingPrice > 0 ? o.underlyingPrice : args.indexPrice;
    const sigma = o.markIv !== null && o.markIv > 0 ? o.markIv / 100 : null;
    const gamma = o.gamma !== undefined && o.gamma !== null && o.gamma > 0 ? o.gamma : null;
    if (!p || !(T > 0) || !(o.openInterest > 0) || (sigma === null && gamma === null)) {
      skipped += 1;
      continue;
    }
    legs.push({ strike: p.strike, type: p.type, oi: o.openInterest, F, T, sigma, gamma });
  }
  const spot = args.indexPrice;
  const byStrike = new Map<number, { net: number; call: number; put: number }>();
  let total = 0;
  let gross = 0;
  for (const leg of legs) {
    const g = legGex(leg, spot, args.convention);
    total += g;
    gross += Math.abs(g);
    const s = byStrike.get(leg.strike) ?? { net: 0, call: 0, put: 0 };
    s.net += g;
    if (leg.type === "call") s.call += g; else s.put += g;
    byStrike.set(leg.strike, s);
  }
  const strikes = [...byStrike.entries()].map(([strike, v]) => ({ strike, ...v })).sort((a, b) => a.strike - b.strike);
  const maxBy = (f: (s: StrikeGex) => number) => strikes.reduce<StrikeGex | null>((m, s) => (f(s) > 0 && (m === null || f(s) > f(m)) ? s : m), null);
  const callWall = maxBy((s) => Math.abs(s.call))?.strike ?? null;
  const putWall = maxBy((s) => Math.abs(s.put))?.strike ?? null;

  // Zero-gamma flip: sweep spot ±15% in 0.5% steps, re-pricing gamma; the crossing nearest spot, interpolated.
  let zeroGamma: number | null = null;
  if (legs.length > 0 && legs.every((l) => l.sigma !== null)) {
    const pts: { s: number; g: number }[] = [];
    for (let k = -30; k <= 30; k++) {
      const shift = 1 + k * 0.005;
      pts.push({ s: spot * shift, g: legs.reduce((acc, l) => acc + legGex(l, spot, args.convention, shift === 1 ? 1.0000001 : shift), 0) });
    }
    let best: number | null = null;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      if (a.g === 0 || Math.sign(a.g) !== Math.sign(b.g)) {
        const x = a.g === b.g ? a.s : a.s + ((0 - a.g) * (b.s - a.s)) / (b.g - a.g);
        if (best === null || Math.abs(x - spot) < Math.abs(best - spot)) best = x;
      }
    }
    zeroGamma = best === null ? null : Math.round(best * 100) / 100;
  }

  let regime: Regime = "unknown";
  if (gross > 0) {
    if (Math.abs(total) / gross < args.neutralBandPct / 100) regime = "neutral";
    else regime = total > 0 ? "positive" : "negative";
  }
  const top = [...strikes].sort((a, b) => Math.abs(b.net) - Math.abs(a.net)).slice(0, Math.max(0, args.topStrikes));
  const levels: GexLevel[] = top.map((s) => ({ price: s.strike, kind: "strike" as const, gex: s.net }));
  if (callWall !== null) levels.push({ price: callWall, kind: "call_wall", gex: byStrike.get(callWall)?.call ?? null });
  if (putWall !== null) levels.push({ price: putWall, kind: "put_wall", gex: byStrike.get(putWall)?.put ?? null });
  if (zeroGamma !== null) levels.push({ price: zeroGamma, kind: "zero_gamma", gex: null });
  levels.sort((a, b) => a.price - b.price);
  return {
    totalGex: total,
    grossGex: gross,
    regime,
    callWall,
    putWall,
    zeroGamma,
    strikes,
    levels,
    used: legs.length,
    skipped,
    method: {
      source: "Deribit public API: public/get_book_summary_by_currency (open interest, mark IV, underlying price) and public/get_index_price",
      gamma: legs.some((l) => l.gamma !== null) ? "Deribit ticker greeks.gamma where read, otherwise Black-76 (r = 0) from mark IV" : "Black-76 (r = 0) from Deribit mark IV and the option's underlying price",
      convention: args.convention === "dealer_short_calls_long_puts" ? "ASSUMPTION: dealers are short calls and long puts" : "ASSUMPTION: dealers are long calls and short puts",
      formula: "gamma × open interest × contract size × spot² × 0.01 (USD per 1% move)",
      contract_size: CONTRACT_SIZE,
      neutral_band_pct: args.neutralBandPct,
      zero_gamma: "spot swept ±15% in 0.5% steps, gamma re-priced; nearest sign change, interpolated",
    },
  };
}

/** Basis between the Kraken mid and the Deribit index, in bps. */
export function basisBps(krakenMid: number, deribitIndex: number): number | null {
  if (!(krakenMid > 0) || !(deribitIndex > 0)) return null;
  return (Math.abs(krakenMid - deribitIndex) / deribitIndex) * 10_000;
}

/** Only BTC and ETH have a Deribit options feed. SOL and every non-crypto market: none. Never another underlying's gamma. */
export function dealerFeedCurrency(asset: string): "BTC" | "ETH" | null {
  const a = asset.toUpperCase();
  if (a === "BTC" || a === "XBT") return "BTC";
  if (a === "ETH") return "ETH";
  return null;
}
