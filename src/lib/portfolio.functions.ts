import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The Kraken book as Kraken itself reports it: cash, every coin held, and what
 * each one would fetch if sold right now. Nothing is assumed. A holding with no
 * readable price is listed as unpriced and left out of the total.
 */

export interface HoldingView {
  /** The asset as Kraken names it, tidied: XXBT becomes XBT. */
  readonly asset: string;
  readonly amount: number;
  /** Sellable bid price in dollars, or null when no price could be read. */
  readonly bidUsd: number | null;
  readonly valueUsd: number | null;
  readonly reason: string;
}

export interface KrakenPortfolio {
  readonly connected: boolean;
  readonly readAtIso: string;
  readonly cashUsd: number | null;
  readonly holdings: readonly HoldingView[];
  /** Cash plus every priced holding. Null when cash itself is unknown. */
  readonly totalUsd: number | null;
  readonly pricedComplete: boolean;
  readonly openOrders: number | null;
  readonly reason: string;
}

/** Kraken's legacy asset codes carry an X or Z prefix. Strip it. */
function tidyAsset(code: string): string {
  const base = code.replace(/\.[A-Z]+$/, "");
  if (base.length === 4 && (base.startsWith("X") || base.startsWith("Z"))) return base.slice(1);
  return base;
}

const DUST = 1e-8;

export const readKrakenPortfolio = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<KrakenPortfolio> => {
    const readAtIso = new Date().toISOString();
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(context.userId);
    if (!stored || !stored.key) {
      return {
        connected: false,
        readAtIso,
        cashUsd: null,
        holdings: [],
        totalUsd: null,
        pricedComplete: false,
        openOrders: null,
        reason: "No Kraken account is connected, so there is nothing to show here yet.",
      };
    }

    const { balances, assetPairs, ticker, openOrderIds } = await import("@/lib/kraken.server");

    let raw: Record<string, string>;
    try {
      raw = await balances(stored.key);
    } catch (e) {
      return {
        connected: true,
        readAtIso,
        cashUsd: null,
        holdings: [],
        totalUsd: null,
        pricedComplete: false,
        openOrders: null,
        reason: e instanceof Error ? e.message : "Kraken did not answer the balance read.",
      };
    }

    let cashUsd: number | null = null;
    const coins: { asset: string; amount: number }[] = [];
    for (const [code, value] of Object.entries(raw)) {
      const amount = Number(value);
      if (!Number.isFinite(amount) || Math.abs(amount) <= DUST) continue;
      const asset = tidyAsset(code);
      if (asset === "USD") {
        cashUsd = (cashUsd ?? 0) + amount;
        continue;
      }
      coins.push({ asset, amount });
    }

    let pairs: Map<string, import("@/domain/kraken").PairSpec> | null = null;
    try {
      pairs = await assetPairs();
    } catch {
      pairs = null;
    }

    const holdings: HoldingView[] = [];
    for (const coin of coins) {
      const spec = pairs?.get(`${coin.asset}/USD`) ?? null;
      if (!spec) {
        holdings.push({
          asset: coin.asset,
          amount: coin.amount,
          bidUsd: null,
          valueUsd: null,
          reason: "Kraken lists no dollar market for this asset, so it cannot be valued here.",
        });
        continue;
      }
      try {
        const top = await ticker(spec);
        const bid = top.bid;
        if (bid === null) {
          holdings.push({
            asset: coin.asset,
            amount: coin.amount,
            bidUsd: null,
            valueUsd: null,
            reason: "No bid is showing, so there is no price it could be sold at.",
          });
          continue;
        }
        holdings.push({
          asset: coin.asset,
          amount: coin.amount,
          bidUsd: bid,
          valueUsd: coin.amount * bid,
          reason: "",
        });
      } catch {
        holdings.push({
          asset: coin.asset,
          amount: coin.amount,
          bidUsd: null,
          valueUsd: null,
          reason: "Kraken did not answer the price read for this asset.",
        });
      }
    }

    holdings.sort((a, b) => (b.valueUsd ?? -1) - (a.valueUsd ?? -1));

    let openOrders: number | null = null;
    try {
      openOrders = (await openOrderIds(stored.key)).size;
    } catch {
      openOrders = null;
    }

    const pricedComplete = holdings.every((h) => h.valueUsd !== null);
    const holdingsValue = holdings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0);

    return {
      connected: true,
      readAtIso,
      cashUsd,
      holdings,
      totalUsd: cashUsd === null ? null : cashUsd + holdingsValue,
      pricedComplete,
      openOrders,
      reason: cashUsd === null ? "Kraken did not report a US dollar balance for this account." : "",
    };
  });
