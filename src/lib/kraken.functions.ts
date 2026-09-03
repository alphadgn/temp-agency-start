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
      try {
        const { balances } = await import("@/lib/kraken.server");
        const held = await balances(stored.key);
        const raw = held["ZUSD"] ?? held["USD"] ?? null;
        const usd = raw === null ? null : Number(raw);
        balancesUsd = usd === null || Number.isNaN(usd) ? null : usd;
        if (usd === null) balanceDetail = "Kraken did not report a USD balance for this account.";
      } catch {
        balanceDetail = "The balance could not be read from Kraken just now, so none is shown.";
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
      accountLabel: z.string().trim().min(1, "Name the Kraken account or subaccount this applies to"),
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
      return { ok: false, detail: "One of those pairs could not be read. Write them as BTC/USD, ETH/USD." };
    }

    try {
      await saveApiKey({
        userId: context.userId,
        accountLabel: data.accountLabel,
        apiKey: data.apiKey,
        apiSecret: data.apiSecret,
        allowlist:
          allowlist === null ? null : allowlist.map((pair) => (pair as { id: string }).id),
      });
    } catch (err) {
      return {
        ok: false,
        detail:
          err instanceof Error
            ? `Kraken refused those credentials, so nothing was stored: ${err.message}`
            : "Kraken refused those credentials, so nothing was stored.",
      };
    }
    return { ok: true, detail: "Stored, encrypted, and never shown again." };
  });

export const disconnectKraken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { forgetKraken } = await import("@/lib/kraken-credentials.server");
    await forgetKraken(context.userId);
    return { ok: true };
  });
