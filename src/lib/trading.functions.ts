import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import type { KillSwitchStatus, StateChangeResult, TradingControl } from "@/lib/trading-state.server";

/** The trading control from the browser's side: read it, switch it. */

export const getTradingControl = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<TradingControl> => {
    const { readTradingControl } = await import("@/lib/trading-state.server");
    return readTradingControl(context.userId);
  });

/** Venue connections and the newest Stop run, polled by the Kill switch panel while a Stop runs. */
export const getKillSwitchStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }): Promise<KillSwitchStatus> => {
    const { readKillSwitchStatus } = await import("@/lib/trading-state.server");
    return readKillSwitchStatus(context.userId);
  });

/** The trading bar and the floating Kill switch both call this; `via` only labels the record entry. */
export const setTradingState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) =>
    z.object({ state: z.enum(["running", "paused", "stopped"]), via: z.enum(["kill_switch", "trading_bar"]).optional() }).parse(d),
  )
  .handler(async ({ data, context }): Promise<StateChangeResult> => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    return applyTradingState(context.userId, data.state, data.via ?? "trading_bar");
  });

export const setAutomatic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ automatic: z.boolean(), notices: z.boolean().optional(), agreed: z.boolean().optional() })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string; control: TradingControl }> => {
    const { applyAuthority } = await import("@/lib/authority.server");
    if (data.automatic) {
      // Switching Automatic ON happens only through Go live; here it can only stay on (notices) or go off.
      const { readTradingControl } = await import("@/lib/trading-state.server");
      const current = await readTradingControl(context.userId);
      if (!current.automatic) {
        return { ok: false, detail: "Automatic is switched on by Go live on a strategy, on the Strategy page.", control: current };
      }
    }
    return applyAuthority({
      supabase: context.supabase,
      userId: context.userId,
      automatic: data.automatic,
      agreed: data.agreed === true,
      notices: data.notices,
    });
  });
