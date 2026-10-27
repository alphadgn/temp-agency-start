/**
 * The holder's own Kraken fee tier (TradeVolume), cached in `kraken_fee_tiers`
 * (service role only) for FEE_TIER_MAX_AGE_MS. Sizing, the venue-rules table,
 * confirmCore's estimate, backtests and the risk review read it here; when it
 * cannot be read they fall back to the published estimate and say so.
 */

import { DEFAULT_TAKER_RATE } from "@/domain/fees";
import { FEE_TIER_MAX_AGE_MS, parseTradeVolume, takerRateFor, type FeeTier } from "@/domain/fee-tier";
import type { KrakenKey } from "@/lib/kraken.server";

/** Kraken pair names the strategies trade (AssetPairs keys, as TradeVolume keys them). */
const DEFAULT_PAIRS = ["XXBTZUSD", "XETHZUSD", "SOLUSD", "XBTUSDC", "ETHUSDC", "SOLUSDC", "XBTUSDT", "ETHUSDT", "SOLUSDT"];

export async function krakenFeeTier(userId: string, opts: { key?: KrakenKey | null; extraPairs?: readonly string[] } = {}): Promise<FeeTier | null> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: row } = await supabaseAdmin.from("kraken_fee_tiers").select("*").eq("user_id", userId).maybeSingle();
  const cached: FeeTier | null = row
    ? { takerPct: (row.taker_pct ?? {}) as Record<string, number>, makerPct: (row.maker_pct ?? {}) as Record<string, number>, volume30d: row.volume_30d === null ? null : Number(row.volume_30d), readAtIso: row.read_at }
    : null;
  const fresh = cached && Date.now() - Date.parse(cached.readAtIso) < FEE_TIER_MAX_AGE_MS && Object.keys(cached.takerPct).length > 0;
  const missing = (opts.extraPairs ?? []).some((p) => cached && cached.takerPct[p] === undefined);
  if (fresh && !missing) return cached;

  let key = opts.key ?? null;
  if (!key) {
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    key = (await loadKraken(userId))?.key ?? null;
  }
  if (!key) return cached;
  try {
    const { tradeVolumeFees } = await import("@/lib/kraken.server");
    const pairs = [...new Set([...DEFAULT_PAIRS, ...(opts.extraPairs ?? [])])];
    const tier = parseTradeVolume(await tradeVolumeFees(key, pairs), new Date().toISOString());
    if (!tier) return cached;
    await supabaseAdmin.from("kraken_fee_tiers").upsert({
      user_id: userId,
      taker_pct: tier.takerPct as never,
      maker_pct: tier.makerPct as never,
      volume_30d: tier.volume30d,
      read_at: tier.readAtIso,
    });
    return tier;
  } catch (e) {
    console.error("[fee-tier]", e instanceof Error ? e.message : e);
    return cached;
  }
}

export interface HolderTakerRate {
  /** Fraction per side. */
  readonly rate: number;
  readonly source: "kraken_tier" | "published_estimate";
  readonly tier: FeeTier | null;
}

/** The holder's taker rate for a pair (or the highest across pairs), else the published estimate. */
export async function holderTakerRate(userId: string, krakenName: string | null = null, key?: KrakenKey | null): Promise<HolderTakerRate> {
  const tier = await krakenFeeTier(userId, { key: key ?? null }).catch(() => null);
  const r = takerRateFor(tier, krakenName);
  return r === null ? { rate: DEFAULT_TAKER_RATE, source: "published_estimate", tier: null } : { rate: r, source: "kraken_tier", tier };
}
