import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { agentDue, scheduledOutcome } from "@/domain/agent-schedule";
import { runDeskFor, type RunDeskInput } from "@/lib/desk-run.server";

/** All entry triggers share one holder lease: scheduled, browser, manual and Hedge Point. */
export async function runScheduledAgents(input: Omit<RunDeskInput, "tempId"> & { immediate?: boolean }) {
  const { supabase: db, userId } = input;
  const { data: settings, error } = await db.from("automation_settings")
    .select("enabled,interval_minutes,venue").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("The schedule could not be read.");
  if (!settings?.enabled) return { ran: false, reason: "the schedule is off", proposed: 0 };
  const token = crypto.randomUUID();
  const { data: claimed, error: claimError } = await db.rpc("claim_desk_run", { _user_id: userId, _token: token });
  if (claimError) throw new Error("The run could not be claimed.");
  if (!claimed) return { ran: false, reason: "another run is already under way", proposed: 0 };
  try {
    const { data: strategy, error: strategyError } = await db.from("strategies").select("kind")
      .eq("user_id", userId).eq("armed", true).limit(1);
    if (strategyError) throw new Error("The armed strategy could not be read.");
    const hedge = strategy?.[0]?.kind === "hedge_point";
    if (input.tick === "hedge" && !hedge) return { ran: false, reason: "no Hedge Point strategy armed", proposed: 0 };
    const { data: posts, error: postError } = await db.from("assignments")
      .select("id,temp_id,schedule_enabled,schedule_interval_minutes,schedule_last_run_at")
      .eq("user_id", userId).eq("active", true).eq("mode", input.mode)
      .order("schedule_last_run_at", { ascending: true, nullsFirst: true }).order("temp_id");
    if (postError) throw new Error("Agent schedules could not be read.");
    const due = (posts ?? []).filter((p) => agentDue({
      enabled: p.schedule_enabled,
      lastRun: input.immediate ? null : p.schedule_last_run_at,
      intervalMinutes: p.schedule_interval_minutes ?? (hedge ? 1 : settings.interval_minutes),
      now: input.now,
    })).slice(0, 4);
    let proposed = 0;
    let ran = 0;
    const reasons: string[] = [];
    for (const p of due) {
      // Fence a worker whose lease expired before starting the next agent.
      const { data: lease } = await db.from("automation_settings").select("run_lease_until")
        .eq("user_id", userId).eq("run_lease_token", token).maybeSingle();
      if (!lease?.run_lease_until || Date.parse(lease.run_lease_until) <= Date.now()) break;
      try {
        const outcome = await runDeskFor({ ...input, tempId: p.temp_id });
        const result = scheduledOutcome(outcome);
        const { error: finishError } = await db.rpc("finish_desk_run", {
          _user_id: userId, _token: token, _assignment_id: p.id, _status: result.status, _reason: result.reason,
        });
        if (finishError) throw new Error("Agent run status could not be saved.");
        proposed += outcome.proposed;
        ran++;
        reasons.push(`TEMP #${p.temp_id}: ${result.reason}`);
      } catch (e) {
        const reason = e instanceof Error ? e.message : "The agent run failed.";
        const { error: finishError } = await db.rpc("finish_desk_run", {
          _user_id: userId, _token: token, _assignment_id: p.id, _status: "failed", _reason: reason,
        });
        if (finishError) console.error("[agent-schedule] status save failed");
        reasons.push(`TEMP #${p.temp_id}: ${reason}`);
      }
    }
    if (due.length > 0) await db.from("automation_settings").update({ last_run_at: new Date().toISOString() })
      .eq("user_id", userId).eq("run_lease_token", token);
    return { ran: ran > 0, proposed, reason: reasons.join("; ") || "no agent is due yet" };
  } finally {
    const { error: releaseError } = await db.from("automation_settings")
      .update({ run_lease_token: null, run_lease_until: null }).eq("user_id", userId).eq("run_lease_token", token);
    if (releaseError) console.error("[agent-schedule] lease release failed; expires automatically");
  }
}