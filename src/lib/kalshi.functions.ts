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
  .handler(async ({ context }): Promise<KalshiStatus & { posture: import("@/domain/credential-posture").CredentialPosture }> => {
    const { kalshiMeta } = await import("@/lib/kalshi-credentials.server");
    const { credentialPosture } = await import("@/domain/credential-posture");
    const meta = await kalshiMeta(context.userId);
    if (meta === null) {
      return {
        connected: false, accountLabel: null, keyType: null, balanceUsd: null, perpsEnabled: null, perpsEquityUsd: null, perpsAvailableUsd: null, permissions: "",
        error: "The stored key could not be read. Disconnect and connect it again.",
        posture: credentialPosture({ venue: "kalshi", entered: false, verifiedAtSave: false, liveEnabled: false, tradePermissionConfirmed: false, operatorTransport: null }),
      };
    }
    const { data: profile } = await context.supabase.from("profiles").select("live_enabled").eq("id", context.userId).maybeSingle();
    const posture = credentialPosture({
      venue: "kalshi",
      entered: meta.entered,
      verifiedAtSave: meta.entered,
      liveEnabled: (profile as { live_enabled?: boolean } | null)?.live_enabled === true,
      tradePermissionConfirmed: false,
      operatorTransport: null,
    });
    return {
      connected: meta.entered,
      accountLabel: meta.accountLabel,
      keyType: meta.keyType,
      balanceUsd: null,
      perpsEnabled: meta.perpsEnabled,
      perpsEquityUsd: null,
      perpsAvailableUsd: null,
      permissions: meta.entered
        ? "Saved when the key was stored. This screen does not call Kalshi, so the balance is not shown. Perps access below is that saved snapshot, not a new check."
        : "",
      error: null,
      posture,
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
  .inputValidator((d: unknown) => z.object({ group: groupSchema, params: z.record(z.string(), z.unknown()), declaredResidence: z.string().max(8).nullable().optional() }).parse(d))
  .handler(async ({ data, context }) => {
    const { perpsParamsSchema } = await import("@/domain/kalshi-perps");
    const { countryFromHeaders, perpsAccess } = await import("@/domain/perps-geo");
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const gate = perpsAccess({
      requestCountry: countryFromHeaders({
        "x-vercel-ip-country": getRequestHeader("x-vercel-ip-country"),
        "cf-ipcountry": getRequestHeader("cf-ipcountry"),
        "cloudfront-viewer-country": getRequestHeader("cloudfront-viewer-country"),
        "x-appengine-country": getRequestHeader("x-appengine-country"),
        "x-country-code": getRequestHeader("x-country-code"),
        "x-geo-country": getRequestHeader("x-geo-country"),
      }),
      declaredResidence: data.declaredResidence ?? null,
    });
    if (gate.blocked) return { ok: false as const, error: gate.notice };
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
    const [{ data: row }, posted, wallets, { killSwitchActive }, { kalshiMeta }] = await Promise.all([
      db.from("perps_strategies").select("params").eq("user_id", context.userId).eq("group_id", data.group).maybeSingle(),
      db.from("assignments").select("temp_id").eq("user_id", context.userId).eq("active", true),
      db.from("wallet_links").select("user_id").eq("user_id", context.userId).limit(1),
      import("@/lib/admin.server"),
      import("@/lib/kalshi-credentials.server"),
    ]);
    const p = readPerpsParams(row?.params);
    const meta = await kalshiMeta(context.userId);
    const perpsEnabled = meta?.perpsEnabled ?? null;
    const blockers = perpsGoLiveBlockers({
      connected: meta?.entered === true,
      perpsEnabled,
      killSwitch: await killSwitchActive(),
      postedTemps: (posted.data ?? []).length,
      linkedWallet: (wallets.data ?? []).length > 0,
      leverage: p.leverage,
      isolationAvailable: false,
    });
    if (meta?.entered) blockers.push("Perps access is the snapshot saved with the key. This check did not call Kalshi.");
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
