export interface VenueMinimum {
  readonly asset: string;
  readonly pair: string;
  /** Kraken's minimum order at the current ask, USD; null = could not be read. */
  readonly minOrderUsd: number | null;
}

/**
 * Kraken's minimum order in dollars for each asset at today's ask, from the
 * public AssetPairs and Ticker endpoints (no key), with the holder's fee tier
 * in the buffer: the same rule the desk applies.
 */
export async function krakenMinimumsFor(userId: string, assets: readonly string[]): Promise<VenueMinimum[]> {
  const { assetPairs, ticker } = await import("@/lib/kraken.server");
  const { krakenFeeTier } = await import("@/lib/fee-tier.server");
  const { takerRateFor } = await import("@/domain/fee-tier");
  const tier = await krakenFeeTier(userId).catch(() => null);
  const { pairForAsset } = await import("@/lib/kraken-board.server");
  const { assetOf } = await import("@/domain/rule-check");
  let specs: Awaited<ReturnType<typeof assetPairs>>;
  try {
    specs = await assetPairs();
  } catch {
    return assets.map((a) => ({ asset: a, pair: pairForAsset(assetOf(a) === "BTC" ? "XBT" : assetOf(a), "USDC"), minOrderUsd: null }));
  }
  const out: VenueMinimum[] = [];
  for (const raw of [...new Set(assets.map((a) => assetOf(a)))]) {
    const base = raw === "BTC" ? "XBT" : raw;
    const pair = [pairForAsset(base, "USDC"), pairForAsset(base, "USD")].find((p) => specs.has(p)) ?? null;
    if (!pair) {
      out.push({ asset: raw, pair: `${base}/USDC`, minOrderUsd: null });
      continue;
    }
    const spec = specs.get(pair)!;
    let minOrderUsd: number | null = null;
    try {
      const top = await ticker(spec);
      if (top.ask) {
        const { minimumOrderUsd } = await import("@/domain/exit-guard");
        const { DEFAULT_TAKER_RATE } = await import("@/domain/fees");
        minOrderUsd = minimumOrderUsd({ orderMin: spec.orderMin, costMin: spec.costMin ?? null, price: top.ask, usdRate: 1, feeRate: takerRateFor(tier, spec.krakenName) ?? DEFAULT_TAKER_RATE });
      }
    } catch {
      minOrderUsd = null;
    }
    out.push({ asset: raw, pair, minOrderUsd });
  }
  return out;
}
