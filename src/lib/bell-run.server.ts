import { dueBell, BELL_BATCH_SIZE, scanAttemptStatus } from "@/domain/bell-run";
import { runThinkTankCycleIfDue } from "@/lib/think-tank-cycle.server";
import { WATCHLIST } from "@/domain/scan-watchlist";

/** Each caller claims one bounded batch; existing desk wakes provide catch-up without another polling job. */
export async function runBellScanAttempt(now: number, trigger: string): Promise<{ ran: boolean; slot: string | null; status: string }> {
  const bell = dueBell(now);
  if (!bell) return { ran: false, slot: null, status: "outside_bell_window" };
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { expireTradeIdeas } = await import("@/lib/trade-idea.server");
  await expireTradeIdeas(now);
  const claim = await db.rpc("claim_bell_scan_attempt", { p_slot: bell.slotKey, p_trigger: trigger });
  if (claim.error) throw new Error(claim.error.message);
  if (!claim.data) return { ran: false, slot: bell.slotKey, status: "claimed_or_finished" };
  const attemptId = claim.data;
  try {
    const result = await runThinkTankCycleIfDue(now, undefined, { resume: true, maxPairs: BELL_BATCH_SIZE });
    const count = await db.from("market_conditions").select("asset", { count: "exact", head: true }).eq("run_id", bell.slotKey);
    if (count.error) throw new Error(count.error.message);
    const status = scanAttemptStatus(result);
    const saved = await db.from("scan_run_attempts").update({ finished_at: new Date().toISOString(), status,
      assets_done: count.count ?? 0, assets_total: WATCHLIST.length, errors: result.errors })
      .eq("id", attemptId).eq("status", "running");
    if (saved.error) throw new Error(saved.error.message);
    if (status === "failed" || result.errors.length) await reportBellProblem(bell.slotKey, result.errors);
    return { ran: result.ran, slot: result.slot, status };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The bell scan did not finish.";
    await db.from("scan_run_attempts").update({ finished_at: new Date().toISOString(), status: "failed", errors: [message] })
      .eq("id", attemptId).eq("status", "running");
    await reportBellProblem(bell.slotKey, [message]);
    throw error;
  }
}

async function reportBellProblem(slot: string, errors: readonly string[]): Promise<void> {
  const { adminAndSuperAdminUserIds, logSystemEvent } = await import("@/lib/admin.server");
  const { notify } = await import("@/lib/notify.server");
  await logSystemEvent("bell-scan", false, `${slot}: ${errors.join("; ")}`);
  const expired = errors.some((message) => message.includes("catch-up window ended"));
  for (const userId of await adminAndSuperAdminUserIds()) {
    await notify(userId, { event: { kind: "market_conditions" }, title: expired ? "Bell scan missed its window" : "Bell scan needs a retry",
      body: expired ? "The scan window ended without a complete report. Stored observations are retained. No trade was placed." : "The market scan is incomplete. Its stored progress will resume on a later wake. No trade was placed.",
      link: "/think-tank-reports", dedupeKey: `bell-retry:${slot}` });
  }
}

/** Return promptly to the scheduler; background work is bounded to one batch. */
export async function wakeBellScan(now: number, trigger: string): Promise<boolean> {
  await closeOverdueBellScans(now);
  if (!dueBell(now)) return false;
  const task = () => runBellScanAttempt(now, trigger).catch((error: unknown) => {
    console.error("[bell-scan]", error instanceof Error ? error.message : "Scan batch failed");
  });
  try {
    const { waitUntil } = await import("cloudflare:workers");
    waitUntil(task());
  } catch (error) {
    if (process.env["NODE_ENV"] === "production") throw error;
    void task();
  }
  return true;
}


/** Seal expired bell work instead of leaving a running cycle stuck indefinitely. */
async function closeOverdueBellScans(now: number): Promise<void> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const closed = await db.from("think_tank_cycles").update({ status: "failed", completed_at: new Date(now).toISOString(),
    report_summary: "The one-hour scan catch-up window ended before completion. Stored observations are retained; no trade was placed." })
    .eq("status", "running").or("slot_key.like.london@%,slot_key.like.new_york@%")
    .lte("scheduled_for", new Date(now - 50 * 60_000).toISOString()).select("slot_key");
  if (closed.error) throw new Error(closed.error.message);
  for (const cycle of closed.data ?? []) await reportBellProblem(cycle.slot_key, ["The scan catch-up window ended."]);
  const attempts = await db.from("scan_run_attempts").update({ status: "abandoned", finished_at: new Date(now).toISOString(),
    errors: ["The attempt expired without completion."] }).eq("status", "running")
    .lte("started_at", new Date(now - 60 * 60_000).toISOString());
  if (attempts.error) throw new Error(attempts.error.message);
}
