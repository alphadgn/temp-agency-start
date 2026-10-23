import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Kalshi: connection status (never key material), connect, disconnect, Kalshi Perps settings, readiness and backtests. */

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
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<KalshiStatus> => {
    const { loadKalshi } = await import("@/lib/kalshi-credentials.server");
    let stored;
    try {
      stored = await loadKalshi(context.userId);
    } catch {
      return { connected: false, accountLabel: null, keyType: null, balanceUsd: null, perpsEnabled: null, perpsEquityUsd: null, perpsAvailableUsd: null, permissions: "", error: "The stored key could not be read. Disconnect and connect it again." };
    }
    if (!stored) return { connected: false, accountLabel: null, keyType: null, balanceUsd: null, perpsEnabled: null, perpsEquityUsd: null, perpsAvailableUsd: null, permissions: "", error: null };
    const { kalshiBalance, kalshiPerpsEnabled, kalshiPerpsBalance } = await import("@/lib/kalshi-api.server");
    let balanceUsd: number | null = null;
    let error: string | null = null;
    try {
      balanceUsd = (await kalshiBalance(stored.key)).balanceUsd;
    } catch (e) {
      error = e instanceof Error ? e.message : "Kalshi did not answer";
    }
    const perpsEnabled = await kalshiPerpsEnabled(stored.key);
    const perps = perpsEnabled ? await kalshiPerpsBalance(stored.key) : null;
    return {
      connected: true,
      accountLabel: stored.accountLabel,
      keyType: stored.keyType,
      balanceUsd,
      perpsEnabled,
      perpsEquityUsd: perps?.equityUsd ?? null,
      perpsAvailableUsd: perps?.availableUsd ?? null,
      permissions:
        "Kalshi API keys carry the account's full trading access; Kalshi has no read-only key. This app only reads balances with it and has no transfer or withdrawal call.",
      error,
    };
  });

export const connectKalshi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ keyId: z.string().min(1).max(100), pem: z.string().min(40).max(10_000) }).parse(d))
  .handler(async ({ data, context }) => {
    const { saveKalshiKey } = await import("@/lib/kalshi-credentials.server");
    return saveKalshiKey({ userId: context.userId, keyId: data.keyId, pem: data.pem });
  });

export const disconnectKalshi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { forgetKalshi } = await import("@/lib/kalshi-credentials.server");
    await forgetKalshi(context.userId);
    return { ok: true as const };
  });

const groupSchema = z.enum(["crypto", "metals", "energy", "indices"]);

export const readPerps = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ group: groupSchema }).parse(d))
  .handler(async ({ data, context }) => {
    const { readPerpsParams } = await import("@/domain/kalshi-perps");
    const { data: row } = await context.supabase.from("perps_strategies").select("params,updated_at").eq("user_id", context.userId).eq("group_id", data.group).maybeSingle();
    return { params: readPerpsParams(row?.params), saved: row !== null, updatedAt: row?.updated_at ?? null };
  });

export const savePerps = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ group: groupSchema, params: z.record(z.string(), z.unknown()) }).parse(d))
  .handler(async ({ data, context }) => {
    const { perpsParamsSchema } = await import("@/domain/kalshi-perps");
    const parsed = perpsParamsSchema.safeParse(data.params);
    if (!parsed.success) return { ok: false as const, error: parsed.error.issues.map((i) => `${i.path.join(".") || "settings"}: ${i.message}`).join("; ") };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("perps_strategies")
      .upsert({ user_id: context.userId, group_id: data.group, params: parsed.data as never, updated_at: new Date().toISOString() }, { onConflict: "user_id,group_id" });
    if (error) return { ok: false as const, error: "The settings could not be saved." };
    return { ok: true as const };
  });

export const readPerpsGoLive = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ group: groupSchema }).parse(d))
  .handler(async ({ data, context }) => {
    const { readPerpsParams } = await import("@/domain/kalshi-perps");
    const { perpsAcknowledgments, perpsGoLiveBlockers } = await import("@/domain/go-live");
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const [{ data: row }, posted, wallets, { killSwitchActive }, { loadKalshi }] = await Promise.all([
      db.from("perps_strategies").select("params").eq("user_id", context.userId).eq("group_id", data.group).maybeSingle(),
      db.from("assignments").select("temp_id").eq("user_id", context.userId).eq("active", true),
      db.from("wallet_links").select("user_id").eq("user_id", context.userId).limit(1),
      import("@/lib/admin.server"),
      import("@/lib/kalshi-credentials.server"),
    ]);
    const p = readPerpsParams(row?.params);
    const stored = await loadKalshi(context.userId).catch(() => null);
    let perpsEnabled: boolean | null = null;
    if (stored) {
      const { kalshiPerpsEnabled } = await import("@/lib/kalshi-api.server");
      perpsEnabled = await kalshiPerpsEnabled(stored.key);
    }
    const blockers = perpsGoLiveBlockers({
      connected: stored !== null,
      perpsEnabled,
      killSwitch: await killSwitchActive(),
      postedTemps: (posted.data ?? []).length,
      linkedWallet: (wallets.data ?? []).length > 0,
      leverage: p.leverage,
      isolationAvailable: false,
    });
    return { blockers, acknowledgments: perpsAcknowledgments({ leverage: p.leverage, marginUsd: p.margin_usd, maxFundingPct: p.max_funding_pct }) };
  });

export const readBacktest = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ kind: z.enum(["short", "kalshi_perps"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { backtestFor } = await import("@/lib/backtests.server");
    let perps;
    if (data.kind === "kalshi_perps") {
      const { readPerpsParams } = await import("@/domain/kalshi-perps");
      const { data: row } = await context.supabase.from("perps_strategies").select("params").eq("user_id", context.userId).eq("group_id", "crypto").maybeSingle();
      perps = readPerpsParams(row?.params);
    }
    try {
      const r = await backtestFor(data.kind, perps);
      return r ? { summary: r.summary, computedAt: r.computedAt, candles: r.candles } : null;
    } catch {
      return null;
    }
  });
