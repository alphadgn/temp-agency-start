import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * The schedule. It runs the same desk run the button runs, so it can propose
 * and it can never execute: every proposal still waits for the holder, in the
 * app or by email, and every cap and supervisor check still applies.
 */

export interface AutomationSettings {
  readonly enabled: boolean;
  readonly intervalMinutes: number;
  readonly mode: "paper" | "live";
  readonly lastRunAtIso: string | null;
}

export const DEFAULT_INTERVAL_MINUTES = 30;

export const getAutomation = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<AutomationSettings> => {
    const { data, error } = await context.supabase
      .from("automation_settings")
      .select("enabled,interval_minutes,mode,last_run_at")
      .eq("user_id", context.userId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return {
      enabled: data?.enabled === true,
      intervalMinutes: data?.interval_minutes ?? DEFAULT_INTERVAL_MINUTES,
      mode: data?.mode === "live" ? "live" : "paper",
      lastRunAtIso: data?.last_run_at ?? null,
    };
  });

export const setAutomation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        enabled: z.boolean(),
        intervalMinutes: z.number().int().min(15).max(1440).default(DEFAULT_INTERVAL_MINUTES),
        mode: z.enum(["paper", "live"]).default("paper"),
      })
      .parse(data),
  )
  .handler(async ({ data, context }): Promise<AutomationSettings> => {
    const { error } = await context.supabase.from("automation_settings").upsert(
      {
        user_id: context.userId,
        enabled: data.enabled,
        interval_minutes: data.intervalMinutes,
        mode: data.mode,
      },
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
      lastRunAtIso: row?.last_run_at ?? null,
    };
  });
