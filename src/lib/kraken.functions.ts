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
      };
    }

    let balancesUsd: number | null = null;
    let balanceDetail: string | null = null;
    if (stored.key) {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(stored.key);
      if (book.ok) {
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
    };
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
