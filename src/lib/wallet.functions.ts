import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";

/**
 * Everything the holder can do with the signing key: put one in, look at what
 * it can see, turn trading off, and take it out again. The key itself is never
 * returned, never rendered and never logged.
 */

export interface WalletStatus {
  readonly connected: boolean;
  readonly address: string | null;
  readonly usdc: number | null;
  readonly allowanceOk: boolean | null;
  readonly tradingState: "running" | "paused" | "stopped";
  readonly armedStrategies: number;
  readonly note: string | null;
}

export const walletStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<WalletStatus> => {
    const { supabase, userId } = context;

    const [{ data: profile }, { data: strategies }] = await Promise.all([
      supabase.from("profiles").select("trading_state").eq("id", userId).maybeSingle(),
      supabase.from("strategies").select("id").eq("user_id", userId).eq("armed", true),
    ]);
    const tradingState =
      profile?.trading_state === "paused" || profile?.trading_state === "stopped" ? profile.trading_state : "running";
    const armedStrategies = strategies?.length ?? 0;

    const { loadCredentials } = await import("@/lib/credentials.server");
    let stored: Awaited<ReturnType<typeof loadCredentials>> = null;
    try {
      stored = await loadCredentials(userId);
    } catch {
      return {
        connected: false,
        address: null,
        usdc: null,
        allowanceOk: null,
        tradingState,
        armedStrategies,
        note: "A key is stored but it cannot be read with the current encryption key.",
      };
    }
    if (!stored) {
      return {
        connected: false,
        address: null,
        usdc: null,
        allowanceOk: null,
        tradingState,
        armedStrategies,
        note: null,
      };
    }

    const { balanceAllowance } = await import("@/lib/clob.server");
    let balance: { usdc: number | null; allowanceOk: boolean | null } = { usdc: null, allowanceOk: null };
    try {
      balance = await balanceAllowance({
        creds: stored.creds,
        address: stored.address,
        signatureType: stored.signatureType,
      });
    } catch {
      balance = { usdc: null, allowanceOk: null };
    }

    return {
      connected: true,
      address: stored.address,
      usdc: balance.usdc,
      allowanceOk: balance.allowanceOk,
      tradingState,
      armedStrategies,
      note: balance.usdc === null ? "The venue did not return a balance just now." : null,
    };
  });

export const saveTradingKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        privateKey: z.string().trim().regex(/^(0x)?[0-9a-fA-F]{64}$/, "That is not a 32-byte private key."),
        funderAddress: z
          .string()
          .trim()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional()
          .or(z.literal("")),
        signatureType: z.number().int().min(0).max(2).default(0),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<{ address: string }> => {
    const { saveKey } = await import("@/lib/credentials.server");
    return saveKey({
      userId: context.userId,
      privateKey: data.privateKey,
      funderAddress: data.funderAddress ? data.funderAddress : null,
      signatureType: data.signatureType,
    });
  });

export const removeTradingKey = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { forgetCredentials } = await import("@/lib/credentials.server");
    await forgetCredentials(context.userId);
    return { ok: true };
  });

export const disarmEverything = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(
    async ({
      context,
    }): Promise<{
      strategiesDisarmed: number;
      expired: number;
    }> => {
      // Disarm stops new trades only. Orders already at the venue and open
      // positions are left alone to run to their exit.
      const { data } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin
        .from("strategies")
        .update({ armed: false })
        .eq("user_id", context.userId)
        .eq("armed", true)
        .select("id");
      await (await import("@/integrations/supabase/client.server")).supabaseAdmin
        .from("automation_settings")
        .update({ enabled: false })
        .eq("user_id", context.userId);
      {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin.from("profiles").update({ automatic: false }).eq("id", context.userId);
      }
      const { applyTradingState } = await import("@/lib/trading-state.server");
      const paused = await applyTradingState(context.userId, "paused");
      return {
        strategiesDisarmed: data?.length ?? 0,
        expired: paused.expired,
      };
    },
  );
