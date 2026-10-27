import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The Kraken connection, from the browser's side. Nothing here ever returns
 * key material: the status is a status, and the secret leaves the browser once
 * and never comes back.
 */

export interface KrakenStatus {
  readonly configured: boolean;
  readonly oauthAvailable: boolean;
  readonly connected: boolean;
  readonly connection: "oauth" | "api_key" | null;
  readonly accountLabel: string | null;
  readonly canTrade: boolean;
  /** null means unrestricted; an empty list means nothing is permitted. */
  readonly allowlist: readonly string[] | null;
  readonly balancesUsd: number | null;
  readonly balanceDetail: string | null;
  /** The cash the desk buys with (largest free balance), e.g. "USDC". */
  readonly cashQuote: string | null;
  /** Pairs the armed strategy needs in that quote that the allowlist does not permit. */
  readonly missingPairs: readonly string[];
}

export const krakenStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<KrakenStatus> => {
    const { loadKraken, oauthConfigured } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(context.userId);
    const oauthAvailable = oauthConfigured();

    if (!stored) {
      return {
        configured: oauthAvailable || true,
        oauthAvailable,
        connected: false,
        connection: null,
        accountLabel: null,
        canTrade: false,
        allowlist: null,
        balancesUsd: null,
        balanceDetail: null,
        cashQuote: null,
        missingPairs: [],
      };
    }

    let balancesUsd: number | null = null;
    let balanceDetail: string | null = null;
    let cashQuote: string | null = null;
    if (stored.key) {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(stored.key);
      if (book.ok) {
        cashQuote = book.quote?.asset ?? null;
        balancesUsd = book.freeCashUsd;
        balanceDetail =
          book.cash.length === 0
            ? "Kraken reports no cash (USD, USDC, USDT, EUR, GBP or CAD) on this account."
            : `Free cash: ${book.cash.map((c) => `${c.asset} ${c.free.toFixed(2)}`).join(", ")}. Total with coins at the bid: $${book.totalUsd.toFixed(2)}${book.complete ? "" : " (some holdings could not be priced and are left out)"}.`;
      } else {
        balanceDetail = book.error;
      }
    }

    return {
      configured: true,
      oauthAvailable,
      connected: true,
      connection: stored.connection,
      accountLabel: stored.accountLabel,
      canTrade: stored.canTrade,
      allowlist: stored.allowlist,
      balancesUsd,
      balanceDetail,
      cashQuote,
      missingPairs: await missingPairsFor(context.supabase, stored.allowlist, cashQuote),
    };
  });

async function missingPairsFor(
  supabase: { from: (t: "strategies") => any },
  allowlist: readonly string[] | null,
  quote: string | null,
): Promise<string[]> {
  if (allowlist === null || quote === null) return [];
  const { pairForAsset } = await import("@/lib/kraken-board.server");
  const { allowlistPermits } = await import("@/domain/kraken");
  const { data } = await supabase.from("strategies").select("params").eq("armed", true);
  const assets = new Set<string>();
  for (const row of (data ?? []) as { params: { rules?: { asset?: string }[] } }[]) {
    for (const r of row.params?.rules ?? []) if (r.asset) assets.add(r.asset.trim().toUpperCase());
  }
  const out: string[] = [];
  for (const a of assets) {
    const pair = pairForAsset(a, quote);
    if (!allowlistPermits(allowlist, pair).allowed) out.push(pair);
  }
  return out;
}

/** The holder adds exactly the pairs shown to them. Never called by the desk. */
export const addKrakenPairs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ pairs: z.array(z.string().min(3).max(20)).min(1).max(20) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { canonicalPair } = await import("@/domain/kraken");
    const ids = data.pairs.map((p) => canonicalPair(p));
    if (ids.some((p) => p === null)) return { ok: false, detail: "One of those pairs could not be read." };
    const { addAllowedPairs } = await import("@/lib/kraken-credentials.server");
    const clean = ids.map((p) => (p as { id: string }).id);
    await addAllowedPairs(context.userId, clean);
    return { ok: true, detail: `Added ${clean.join(", ")} to your allowed pairs.` };
  });

const connectInput = (data: unknown) =>
  z
    .object({
      /** A name for the connection only; Kraken never sees it. The key decides the account. */
      accountLabel: z.string().trim().default(""),
      apiKey: z.string().trim().min(1),
      apiSecret: z.string().trim().min(1),
      /** Empty string means unrestricted (null). A list restricts to exactly those pairs. */
      allowlist: z.string(),
    })
    .parse(data);

export const connectKrakenApiKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(connectInput)
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { canonicalPair } = await import("@/domain/kraken");
    const { saveApiKey } = await import("@/lib/kraken-credentials.server");

    const raw = data.allowlist.trim();
    // An absent restriction and a restriction of nothing are different things.
    const allowlist =
      raw === ""
        ? null
        : raw
            .split(/[,\n]/)
            .map((entry) => entry.trim())
            .filter((entry) => entry.length > 0)
            .map((entry) => canonicalPair(entry));

    if (allowlist !== null && allowlist.some((pair) => pair === null)) {
      return {
        ok: false,
        detail: "One of those pairs could not be read. Write them as BTC/USD, ETH/USD.",
      };
    }

    const {
      checkKrakenKeyPair,
      cleanKeyText,
      explainKrakenError,
      keyProblemText,
      normalizeSecret,
    } = await import("@/domain/kraken-key");
    const apiKey = cleanKeyText(data.apiKey);
    // Signed with exactly as Kraken issues it: standard, padded base64.
    const apiSecret = normalizeSecret(cleanKeyText(data.apiSecret)) ?? cleanKeyText(data.apiSecret);
    const problem = checkKrakenKeyPair(apiKey, apiSecret);
    if (problem) return { ok: false, detail: `${keyProblemText(problem)} Nothing was stored.` };

    const result = await saveApiKey({
      userId: context.userId,
      accountLabel: data.accountLabel || "Kraken account",
      apiKey,
      apiSecret,
      allowlist: allowlist === null ? null : allowlist.map((pair) => (pair as { id: string }).id),
    });
    if (!result.ok) {
      // The cause, never the secret.
      console.error(`[kraken-connect] ${context.userId}: ${result.stage}: ${result.detail}`);
      const prefix =
        result.stage === "kraken"
          ? "Kraken rejected the key"
          : result.stage === "encryption"
            ? "The server is missing its encryption key"
            : "The credentials could not be saved";
      if (result.stage === "kraken") {
        return { ok: false, detail: `${explainKrakenError(result.detail)} Nothing was stored.` };
      }
      return { ok: false, detail: `${prefix}: ${result.detail}. Nothing was stored.` };
    }
    return {
      ok: true,
      detail: result.canTrade
        ? "Stored, encrypted, and never shown again. This key can place orders."
        : "Stored, encrypted, and never shown again. This key can read balances but has no permission to create orders.",
    };
  });

export const disconnectKraken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { forgetKraken } = await import("@/lib/kraken-credentials.server");
    await forgetKraken(context.userId);
    return { ok: true };
  });

/** Every online Kraken spot pair, for the allowlist picker. Public market data only. */
export const krakenPairList = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<string[]> => {
    const { assetPairs } = await import("@/lib/kraken.server");
    const ids = [...(await assetPairs()).keys()];
    const quoteRank = (id: string) => {
      const q = id.split("/")[1] ?? "";
      const order = ["USD", "USDC", "USDT", "EUR", "GBP"];
      const i = order.indexOf(q);
      return i === -1 ? order.length : i;
    };
    return ids.sort((a, b) => quoteRank(a) - quoteRank(b) || a.localeCompare(b));
  });

export interface AllowedPairRow {
  readonly id: string;
  readonly base: string;
  readonly quote: string;
  /** False when Kraken does not list the pair as online right now. */
  readonly tradable: boolean;
  /** Kraken's minimum order in the base asset; null when not listed. */
  readonly orderMin: number | null;
  readonly usedByArmedStrategy: boolean;
}

/** The holder's allowed pairs with Kraken's current status. Never returns key material. */
export const krakenAllowedPairs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ allowlist: AllowedPairRow[] | null; connected: boolean }> => {
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(context.userId);
    if (!stored) return { allowlist: null, connected: false };
    if (stored.allowlist === null) return { allowlist: null, connected: true };
    const { assetPairs } = await import("@/lib/kraken.server");
    const { canonicalPair } = await import("@/domain/kraken");
    const { pairForAsset } = await import("@/lib/kraken-board.server");
    let specs: Awaited<ReturnType<typeof assetPairs>> | null = null;
    try {
      specs = await assetPairs();
    } catch {
      specs = null;
    }
    const { data } = await context.supabase.from("strategies").select("params").eq("armed", true);
    const assets = new Set<string>();
    for (const row of (data ?? []) as { params: { rules?: { asset?: string }[] } }[]) {
      for (const r of row.params?.rules ?? []) if (r.asset) assets.add(r.asset.trim().toUpperCase());
    }
    const rows = stored.allowlist.map((id): AllowedPairRow => {
      const canon = canonicalPair(id);
      const spec = specs?.get(id) ?? null;
      const base = canon?.base ?? id.split("/")[0] ?? id;
      const quote = canon?.quote ?? id.split("/")[1] ?? "";
      const used = [...assets].some((a) => pairForAsset(a, quote) === id);
      return {
        id,
        base,
        quote,
        tradable: spec !== null,
        orderMin: spec ? spec.orderMin : null,
        usedByArmedStrategy: used,
      };
    });
    return { allowlist: rows, connected: true };
  });

/**
 * The holder removes one pair after confirming. Refused while an order on that
 * pair is open or the account holds the base coin. Never cancels or sells.
 */
export const removeKrakenPair = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ pair: z.string().min(3).max(20) }).parse(data))
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { canonicalPair } = await import("@/domain/kraken");
    const canon = canonicalPair(data.pair);
    if (!canon) return { ok: false, detail: "That pair could not be read." };
    const { loadKraken, removeAllowedPair } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(context.userId);
    if (!stored) return { ok: false, detail: "Kraken is not connected." };
    if (stored.allowlist === null) {
      return { ok: false, detail: "Your pairs are unrestricted, so there is no list to remove from." };
    }
    if (!stored.allowlist.includes(canon.id)) {
      return { ok: false, detail: `${canon.id} is not on your allowed pairs.` };
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: openRows, error } = await supabaseAdmin
      .from("proposals")
      .select("id")
      .eq("user_id", context.userId)
      .eq("venue", "kraken")
      .eq("pair", canon.id)
      .in("state", ["pending", "approved", "placing", "placed", "resting"])
      .limit(1);
    if (error) return { ok: false, detail: "Open orders could not be checked, so nothing was removed." };
    if ((openRows ?? []).length > 0) {
      return {
        ok: false,
        detail: `${canon.id} has an open proposal or order. Nothing was removed and nothing was cancelled.`,
      };
    }
    if (stored.key) {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(stored.key);
      if (!book.ok) {
        return { ok: false, detail: "Your Kraken holdings could not be read, so nothing was removed." };
      }
      const strip = (a: string) => a.toUpperCase().replace(/\.(F|S|M|B|P)$/, "");
      const names = new Set([canon.base, `X${canon.base}`, `Z${canon.base}`]);
      if (canon.base === "XBT") ["BTC", "XXBT"].forEach((n) => names.add(n));
      if (canon.base === "XDG") ["DOGE", "XXDG"].forEach((n) => names.add(n));
      if (book.coins.some((c) => names.has(strip(c.asset)) && c.amount > 0)) {
        return {
          ok: false,
          detail: `You hold ${canon.base}, an open position on ${canon.id}. Nothing was removed and nothing was sold.`,
        };
      }
    }
    await removeAllowedPair(context.userId, canon.id);
    return { ok: true, detail: `Removed ${canon.id} from your allowed pairs. Nothing was cancelled or sold.` };
  });

export interface VenueMinimum {
  readonly asset: string;
  readonly pair: string;
  /** Kraken's minimum order at the current ask, USD; null = could not be read. */
  readonly minOrderUsd: number | null;
}

/**
 * Kraken's minimum order in dollars for each asset at today's ask, from the
 * public AssetPairs and Ticker endpoints (no key). The strategy card compares
 * it with the stake so a stake the venue would refuse is shown, not hidden.
 */
export const krakenMinimums = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ assets: z.array(z.string().min(1).max(12)).max(20) }).parse(d))
  .handler(async ({ data, context }): Promise<VenueMinimum[]> => {
    const { assetPairs, ticker } = await import("@/lib/kraken.server");
    const { krakenFeeTier } = await import("@/lib/fee-tier.server");
    const { takerRateFor } = await import("@/domain/fee-tier");
    const tier = await krakenFeeTier(context.userId).catch(() => null);
    const { pairForAsset } = await import("@/lib/kraken-board.server");
    const { assetOf } = await import("@/domain/rule-check");
    let specs: Awaited<ReturnType<typeof assetPairs>>;
    try {
      specs = await assetPairs();
    } catch {
      return data.assets.map((a) => ({ asset: a, pair: pairForAsset(assetOf(a) === "BTC" ? "XBT" : assetOf(a), "USDC"), minOrderUsd: null }));
    }
    const out: VenueMinimum[] = [];
    for (const raw of [...new Set(data.assets.map((a) => assetOf(a)))]) {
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
          // ordermin x price or costmin, whichever is larger, plus a fee buffer: the same rule the desk applies.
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
  });

/** The holder's own Kraken fee tier (TradeVolume), or the published estimate when it cannot be read. */
export const holderFeeRate = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ takerPct: number; makerPct: number | null; source: "kraken_tier" | "published_estimate"; readAtIso: string | null; volume30dUsd: number | null }> => {
    const { holderTakerRate } = await import("@/lib/fee-tier.server");
    const { makerRateFor } = await import("@/domain/fee-tier");
    const r = await holderTakerRate(context.userId);
    const maker = makerRateFor(r.tier, null);
    return {
      takerPct: Math.round(r.rate * 10_000) / 100,
      makerPct: maker === null ? null : Math.round(maker * 10_000) / 100,
      source: r.source,
      readAtIso: r.tier?.readAtIso ?? null,
      volume30dUsd: r.tier?.volume30d ?? null,
    };
  });
