import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { requireHolderAuth } from "@/lib/holder-gate.middleware";
import { AGENT_INTERVALS, agentNextDue } from "@/domain/agent-schedule";

export const readAgentSchedules = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .handler(async ({ context }) => {
    const { supabase: db, userId } = context;
    const [{ data: settings, error: settingsError }, { data: posts, error }, { data: strategy, error: strategyError }] = await Promise.all([
      db.from("automation_settings").select("enabled,interval_minutes,run_lease_until").eq("user_id", userId).maybeSingle(),
      db.from("assignments").select("id,temp_id,schedule_enabled,schedule_interval_minutes,schedule_last_run_at,schedule_status,schedule_reason")
        .eq("user_id", userId).eq("active", true).order("temp_id"),
      db.from("strategies").select("kind").eq("user_id", userId).eq("armed", true).limit(1),
    ]);
    if (error || settingsError || strategyError) throw new Error("Agent schedules could not be read.");
    return (posts ?? []).map((p) => {
      const interval = p.schedule_interval_minutes ?? (strategy?.[0]?.kind === "hedge_point" ? 1 : settings?.interval_minutes ?? 15);
      const next = agentNextDue(p.schedule_last_run_at, interval);
      return {
        id: p.id, tempId: p.temp_id, enabled: p.schedule_enabled, scheduleOn: settings?.enabled === true,
        intervalMinutes: interval, inherited: p.schedule_interval_minutes === null,
        lastRunAt: p.schedule_last_run_at, nextDueAt: next === null ? null : new Date(next).toISOString(),
        status: p.schedule_status, reason: p.schedule_reason,
      };
    });
  });

export const saveAgentSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth, requireHolderAuth])
  .inputValidator((d: unknown) => z.object({ assignmentId: z.string().uuid(), enabled: z.boolean(), intervalMinutes: z.number().int().nullable() })
    .refine((d) => d.intervalMinutes === null || AGENT_INTERVALS.some((n) => n === d.intervalMinutes), "Choose a supported interval.").parse(d))
  .handler(async ({ context, data }) => {
    const { data: row, error } = await context.supabase.from("assignments").select("id")
      .eq("id", data.assignmentId).eq("user_id", context.userId).eq("active", true).maybeSingle();
    if (error || !row) throw new Error("That active assignment is not on your account.");
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { error: saveError } = await db.from("assignments")
      .update({ schedule_enabled: data.enabled, schedule_interval_minutes: data.intervalMinutes })
      .eq("id", row.id).eq("user_id", context.userId).eq("active", true);
    if (saveError) throw new Error("The agent schedule could not be saved.");
    return { ok: true };
  });