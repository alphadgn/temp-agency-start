/**
 * A holder's own Kraken fee tier, read from Kraken's private TradeVolume
 * endpoint (docs.kraken.com/api-reference/account-data/get-trade-volume).
 * Pure: parsing and lookups only.
 *
 * TradeVolume returns, per pair (keyed by Kraken's pair name, e.g. `XXBTZUSD`,
 * `XBTUSDC`), the taker side in `fees` and the maker side in `fees_maker`, in
 * percent per side, for the holder's 30-day volume. The app's published
 * estimate is used only when the tier cannot be read, and is labelled so.
 */

import type { PairSpec } from "./kraken";

export interface FeeTier {
  /** Taker percent per side, keyed by Kraken pair name. */
  readonly takerPct: Readonly<Record<string, number>>;
  /** Maker percent per side, keyed by Kraken pair name. */
  readonly makerPct: Readonly<Record<string, number>>;
  /** 30-day volume Kraken uses for the tier, in its stated currency (USD). */
  readonly volume30d: number | null;
  readonly readAtIso: string;
}

const pct = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** TradeVolume `result` -> tier. Returns null when no pair carries a fee. */
export function parseTradeVolume(result: unknown, readAtIso: string): FeeTier | null {
  const r = result as { volume?: unknown; fees?: Record<string, { fee?: unknown }>; fees_maker?: Record<string, { fee?: unknown }> } | null;
  const takerPct: Record<string, number> = {};
  const makerPct: Record<string, number> = {};
  for (const [k, v] of Object.entries(r?.fees ?? {})) {
    const f = pct(v?.fee);
    if (f !== null) takerPct[k] = f;
  }
  for (const [k, v] of Object.entries(r?.fees_maker ?? {})) {
    const f = pct(v?.fee);
    if (f !== null) makerPct[k] = f;
  }
  if (Object.keys(takerPct).length === 0) return null;
  return { takerPct, makerPct, volume30d: pct(r?.volume), readAtIso };
}

/**
 * Taker rate (fraction) for one pair. A pair the tier does not list uses the
 * highest taker rate the tier shows: never a lower guess.
 */
export function takerRateFor(tier: FeeTier | null, krakenName: string | null): number | null {
  if (!tier) return null;
  const own = krakenName ? tier.takerPct[krakenName] : undefined;
  const v = own ?? Math.max(...Object.values(tier.takerPct));
  return Number.isFinite(v) ? v / 100 : null;
}

export function makerRateFor(tier: FeeTier | null, krakenName: string | null): number | null {
  if (!tier) return null;
  const vals = Object.values(tier.makerPct);
  if (vals.length === 0) return null;
  const own = krakenName ? tier.makerPct[krakenName] : undefined;
  return (own ?? Math.max(...vals)) / 100;
}

/** The spec with the holder's own fees in place of AssetPairs' first-tier fees, when the tier was read. */
export function withHolderFees<T extends PairSpec>(spec: T, tier: FeeTier | null): T & { readonly feeSource?: string } {
  if (!tier) return spec;
  const taker = takerRateFor(tier, spec.krakenName);
  const maker = makerRateFor(tier, spec.krakenName);
  return {
    ...spec,
    takerFeePct: taker === null ? spec.takerFeePct ?? null : round4(taker * 100),
    makerFeePct: maker === null ? spec.makerFeePct ?? null : round4(maker * 100),
    feeSource: `your 30-day tier, Kraken TradeVolume read ${tier.readAtIso.slice(0, 16).replace("T", " ")} UTC`,
  };
}

const round4 = (n: number) => Math.round(n * 10_000) / 10_000;

/** A tier older than this is read again. */
export const FEE_TIER_MAX_AGE_MS = 6 * 60 * 60 * 1000;
