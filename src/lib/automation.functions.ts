import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The schedule. It runs the same desk run the button runs, without a browser
 * tab. Automatic (stored on the account by Go live) decides inside the caps
 * with no extra per-trade prompt. Manual still waits for the holder. The
 * kill switch, Pause and Stop still apply. This file is the existing
 * per-holder schedule; it is not a per-agent schedule.
 */

export type VenueChoice = "polymarket" | "kraken" | "robinhood" | "both";

export interface AutomationSettings {
  readonly enabled: boolean;
  readonly intervalMinutes: number;
  readonly mode: "live";
  readonly venue: VenueChoice;
  readonly lastRunAtIso: string | null;
}

export const DEFAULT_INTERVAL_MINUTES = 15;

function venueOf(value: unknown): VenueChoice {
  return value === "polymarket" || value === "kraken" || value === "robinhood" ? value : "both";
}

export const getAutomation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AutomationSettings> => {
    const { data, error } = await context.supabase
      .from("automation_settings")
      .select("enabled,interval_minutes,mode,venue,last_run_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return {
      enabled: data?.enabled === true,
      intervalMinutes: data?.interval_minutes ?? DEFAULT_INTERVAL_MINUTES,
      mode: "live" as const,
      venue: venueOf((data as { venue?: unknown } | null)?.venue),
      lastRunAtIso: data?.last_run_at ?? null,
    };
  });

export const setAutomation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        enabled: z.boolean(),
        intervalMinutes: z.number().int().min(5).max(1440).default(DEFAULT_INTERVAL_MINUTES),
        mode: z.literal("live").default("live"),
        venue: z.enum(["polymarket", "kraken", "robinhood", "both"]).default("both"),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<AutomationSettings> => {
    if (data.enabled) {
      // The schedule is switched ON only by Go live / Go paper; here it can change interval or go off.
      const { data: cur } = await context.supabase.from("automation_settings").select("enabled").eq("user_id", context.userId).maybeSingle();
      if (cur?.enabled !== true) throw new Error("The schedule is switched on by Go live or Go paper on a strategy, on the Strategy page.");
    }
    const { error } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin.from("automation_settings").upsert(
      {
        user_id: context.userId,
        enabled: data.enabled,
        interval_minutes: data.intervalMinutes,
        mode: data.mode,
        venue: data.venue,
      } as never,
      { onConflict: "user_id" },
    );
    if (error) throw new Error(error.message);
    const { data: row } = await context.supabase
      .from("automation_settings")
      .select("last_run_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    return {
      enabled: data.enabled,
      intervalMinutes: data.intervalMinutes,
      mode: data.mode,
      venue: data.venue,
      lastRunAtIso: row?.last_run_at ?? null,
    };
  });

/**
 * Switch the book a TEMP works without touching anything else about the
 * schedule. The holder can do this at any time; the next run reads it.
 */
export const setVenue = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ venue: z.enum(["polymarket", "kraken", "robinhood", "both"]) }).parse(data),
  )
  .handler(async ({ data, context }): Promise<{ venue: VenueChoice }> => {
    const { data: current } = await context.supabase
      .from("automation_settings")
      .select("enabled,interval_minutes,mode")
      .eq("user_id", context.userId)
      .maybeSingle();
    const { error } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin.from("automation_settings").upsert(
      {
        user_id: context.userId,
        enabled: current?.enabled ?? true,
        interval_minutes: current?.interval_minutes ?? DEFAULT_INTERVAL_MINUTES,
        mode: "live",
        venue: data.venue,
      } as never,
      { onConflict: "user_id" },
    );
    if (error) throw new Error(error.message);
    // The posting each active TEMP works follows the switch, exactly as the
    // hire page sets it: "both" on an assignment means every spot venue,
    // each decision buying where it is cheapest after fees.
    const { error: assignError } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin
      .from("assignments")
      .update({ venue: data.venue })
      .eq("user_id", context.userId)
      .eq("active", true);
    if (assignError) throw new Error(assignError.message);
    return { venue: data.venue };
  });
