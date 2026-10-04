import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { VenueCapability } from "@/domain/venue";

/** Robinhood connection status. Never returns key material. */
export const robinhoodStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<VenueCapability> => {
    const { robinhoodAdapter } = await import("@/lib/robinhood.server");
    return robinhoodAdapter.capability(context.userId);
  });

export const verifyRobinhood = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: boolean; detail: string }> => {
    const { robinhoodAdapter } = await import("@/lib/robinhood.server");
    const cap = await robinhoodAdapter.capability(context.userId);
    return { ok: cap.connected, detail: cap.detail };
  });

export const disconnectRobinhood = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ ok: true }> => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("robinhood_credentials" as never).delete().eq("user_id", context.userId);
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
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ live_enabled: data.enabled } as never)
      .eq("id", context.userId);
    if (error) throw new Error("Could not change live trading");
    return { liveEnabled: data.enabled };
  });
