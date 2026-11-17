import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/** Kalshi: connection status (never key material), connect, disconnect, event-contract balances and Short backtests. */

export interface KalshiStatus {
  readonly connected: boolean;
  readonly accountLabel: string | null;
  readonly keyType: "rsa" | "ed25519" | null;
  /** Event-contract cash, USD; null = unknown. */
  readonly balanceUsd: number | null;
  readonly perpsEnabled: boolean | null;
  readonly perpsEquityUsd: number | null;
  readonly perpsAvailableUsd: number | null;
  readonly permissions: string;
  readonly error: string | null;
}

export const kalshiStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<KalshiStatus> => {
    const { loadKalshi } = await import("@/lib/kalshi-credentials.server");
    let stored;
    try {
      stored = await loadKalshi(context.userId);
    } catch {
      return { connected: false, accountLabel: null, keyType: null, balanceUsd: null, perpsEnabled: null, perpsEquityUsd: null, perpsAvailableUsd: null, permissions: "", error: "The stored key could not be read. Disconnect and connect it again." };
    }
    if (!stored) return { connected: false, accountLabel: null, keyType: null, balanceUsd: null, perpsEnabled: null, perpsEquityUsd: null, perpsAvailableUsd: null, permissions: "", error: null };
    const { kalshiBalance } = await import("@/lib/kalshi-api.server");
    let balanceUsd: number | null = null;
    let error: string | null = null;
    try {
      balanceUsd = (await kalshiBalance(stored.key)).balanceUsd;
    } catch (e) {
      error = e instanceof Error ? e.message : "Kalshi did not answer";
    }
    return {
      connected: true,
      accountLabel: stored.accountLabel,
      keyType: stored.keyType,
      balanceUsd,
      perpsEnabled: null,
      perpsEquityUsd: null,
      perpsAvailableUsd: null,
      permissions:
        "Kalshi API keys carry the account's full trading access; Kalshi has no read-only key. This app only reads balances with it and has no transfer or withdrawal call.",
      error,
    };
  });

export const connectKalshi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ keyId: z.string().min(1).max(100), pem: z.string().min(40).max(10_000) }).parse(d))
  .handler(async ({ data, context }) => {
    const { saveKalshiKey } = await import("@/lib/kalshi-credentials.server");
    return saveKalshiKey({ userId: context.userId, keyId: data.keyId, pem: data.pem });
  });

export const disconnectKalshi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { forgetKalshi } = await import("@/lib/kalshi-credentials.server");
    await forgetKalshi(context.userId);
    return { ok: true as const };
  });

export const readBacktest = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ kind: z.enum(["short"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { backtestFor } = await import("@/lib/backtests.server");
    try {
      const r = await backtestFor(data.kind);
      return r ? { summary: r.summary, computedAt: r.computedAt, candles: r.candles } : null;
    } catch {
      return null;
    }
  });
