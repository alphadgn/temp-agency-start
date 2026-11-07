import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { VenueCapability } from "@/domain/venue";

/** Robinhood connection status. Never returns key material and does not call Robinhood. */
export const robinhoodStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<VenueCapability & { posture: import("@/domain/credential-posture").CredentialPosture; accountLabel: string | null }> => {
    const { robinhoodMeta } = await import("@/lib/robinhood-credentials.server");
    const { credentialPosture } = await import("@/domain/credential-posture");
    const { robinhoodTransport } = await import("@/lib/robinhood.server");
    const [meta, profile] = await Promise.all([
      robinhoodMeta(context.userId),
      context.supabase.from("profiles").select("live_enabled").eq("id", context.userId).maybeSingle(),
    ]);
    const entered = meta?.entered === true;
    const transport = robinhoodTransport();
    const posture = credentialPosture({
      venue: "robinhood",
      entered,
      verifiedAtSave: entered,
      liveEnabled: (profile.data as { live_enabled?: boolean } | null)?.live_enabled === true,
      tradePermissionConfirmed: false,
      operatorTransport: transport.kind === "direct" ? null : transport.kind === "mcp" ? "mcp" : "worker",
    });
    return {
      venue: "robinhood",
      configured: entered,
      connected: entered,
      canTrade: false,
      paperAvailable: false,
      accountLabel: meta?.accountLabel ?? null,
      posture,
      detail: posture.lines.join(" "),
    };
  });

export const verifyRobinhood = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; detail: string }> => {
    const { robinhoodAdapter } = await import("@/lib/robinhood.server");
    try {
      const b = await robinhoodAdapter.balance(context.userId);
      return {
        ok: true,
        detail: `Robinhood answered: buying power ${b.cashUsd === null ? "unknown" : `$${b.cashUsd.toFixed(2)}`}${b.complete ? "" : " (some holdings have no Robinhood price, so the total is incomplete)"}.`,
      };
    } catch (e) {
      return { ok: false, detail: e instanceof Error ? e.message : "Robinhood did not answer" };
    }
  });

/** Paste a key: verified read-only (account + holdings) before it is stored. */
export const connectRobinhood = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ apiKey: z.string().trim().min(8).max(200), privateKey: z.string().trim().min(40).max(200) }).parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string }> => {
    const { saveRobinhoodKey } = await import("@/lib/robinhood-credentials.server");
    const r = await saveRobinhoodKey({ userId: context.userId, apiKey: data.apiKey, privateKeyB64: data.privateKey });
    if (r.ok) return { ok: true, detail: `Connected ${r.accountLabel}. ${r.holdings} coin holding(s) read.` };
    const prefix = r.stage === "robinhood" ? "Robinhood rejected the key" : r.stage === "format" ? "Not a valid key" : r.stage === "encryption" ? "The server cannot encrypt keys" : "Could not save";
    return { ok: false, detail: `${prefix}: ${r.detail}` };
  });

export const disconnectRobinhood = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { forgetRobinhood } = await import("@/lib/robinhood-credentials.server");
    await forgetRobinhood(context.userId);
    return { ok: true };
  });

/** LIVE opt-in. Off by default: every TEMP trains on PAPER until this is on. */
export const liveTradingStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ liveEnabled: boolean }> => {
    const { data } = await context.supabase
      .from("profiles")
      .select("live_enabled")
      .eq("id", context.userId)
      .maybeSingle();
    return { liveEnabled: (data as { live_enabled?: boolean } | null)?.live_enabled === true };
  });

export const setLiveTrading = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }): Promise<{ liveEnabled: boolean }> => {
    // Going live happens only through Go live (one transaction with every agreement).
    if (data.enabled) throw new Error("Live is switched on by Go live on a strategy, on the Strategy page.");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ live_enabled: data.enabled } as never)
      .eq("id", context.userId);
    if (error) throw new Error("Could not change live trading");
    return { liveEnabled: data.enabled };
  });

/**
 * Venue trade rules (lot/size decimals, tick, minimums, fees and formula,
 * leverage cap, margin mode, native stops) read from the venues. Kraken and
 * Kalshi are public data; Robinhood uses the caller's own key.
 */
export const readVenueRules = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ venue: z.enum(["kraken", "robinhood", "kalshi"]).nullable().default(null) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<import("@/domain/venue-rules").VenueRules[]> => {
    const { venueRulesFor } = await import("@/lib/venue-rules.server");
    return venueRulesFor(context.userId, data.venue);
  });

/** Dry run: the holder's Re-entry stake sized on Kraken, Robinhood and Kalshi with live prices. Places nothing. */
export const readReentryDryRun = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<import("@/lib/sizing-dry-run.server").DryRun> => {
    const { reentryDryRun } = await import("@/lib/sizing-dry-run.server");
    return reentryDryRun(context.userId);
  });
