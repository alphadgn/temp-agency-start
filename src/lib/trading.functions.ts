import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { StateChangeResult, TradingControl } from "@/lib/trading-state.server";

/** The trading control from the browser's side: read it, switch it. */

export const getTradingControl = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<TradingControl> => {
    const { readTradingControl } = await import("@/lib/trading-state.server");
    return readTradingControl(context.userId);
  });

export const setTradingState = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ state: z.enum(["running", "paused", "stopped"]) }).parse(d))
  .handler(async ({ data, context }): Promise<StateChangeResult> => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    return applyTradingState(context.userId, data.state);
  });

export const setAutomatic = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ automatic: z.boolean(), notices: z.boolean().optional(), agreed: z.boolean().optional() })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; detail: string; control: TradingControl }> => {
    const { applyAuthority } = await import("@/lib/authority.server");
    return applyAuthority({
      supabase: context.supabase,
      userId: context.userId,
      automatic: data.automatic,
      agreed: data.agreed === true,
      notices: data.notices,
    });
  });
