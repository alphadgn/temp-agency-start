import { dueBell, BELL_BATCH_SIZE, bellChainLimit, continueBellBatch, scanAttemptStatus } from "@/domain/bell-run";
import { forceStalledStageVerdicts } from "@/domain/bell-pipeline";
import { emptyStages, type StageMap } from "@/domain/muse-qc";
import { runThinkTankCycleIfDue } from "@/lib/think-tank-cycle.server";
import { WATCHLIST } from "@/domain/scan-watchlist";
import type { Json } from "@/integrations/supabase/types";

export interface BellAttemptResult {
  readonly ran: boolean;
  readonly slot: string | null;
  readonly status: string;
  readonly assetsDone: number;
}

/** Each caller claims one bounded batch; existing desk wakes provide catch-up without another polling job. */
export async function runBellScanAttempt(now: number, trigger: string): Promise<BellAttemptResult> {
  const bell = dueBell(now);
  if (!bell) return { ran: false, slot: null, status: "outside_bell_window", assetsDone: 0 };
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { expireTradeIdeas } = await import("@/lib/trade-idea.server");
  await expireTradeIdeas(now);
  const claim = await db.rpc("claim_bell_scan_attempt", { p_slot: bell.slotKey, p_trigger: trigger });
  if (claim.error) throw new Error(claim.error.message);
  if (!claim.data) return { ran: false, slot: bell.slotKey, status: "claimed_or_finished", assetsDone: 0 };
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
    return { ran: result.ran, slot: result.slot, status, assetsDone: count.count ?? 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The bell scan did not finish.";
    await db.from("scan_run_attempts").update({ finished_at: new Date().toISOString(), status: "failed", errors: [message] })
      .eq("id", attemptId).eq("status", "running");
    await reportBellProblem(bell.slotKey, [message]);
    throw error;
  }
}

/** An incomplete or failed scan is recorded for admins in the system log and never sends a notification. */
async function reportBellProblem(slot: string, errors: readonly string[]): Promise<void> {
  const { logSystemEvent } = await import("@/lib/admin.server");
  await logSystemEvent("bell-scan", false, `${slot}: ${errors.join("; ")}`);
}

/**
 * Claim bounded batches from this wake until the watchlist is read or the bell
 * arrives. A batch that adds no pairs stops the chain. Later wakes resume it.
 */
async function drainBellLead(now: number, trigger: string): Promise<void> {
  const bell = dueBell(now);
  if (!bell) return;
  const bellAt = Date.parse(bell.bellAt);
  const watchlist = WATCHLIST.length;
  const maxChain = bellChainLimit(watchlist, BELL_BATCH_SIZE);
  let previousPackets = 0;
  let chained = 0;
  for (;;) {
    const result = await runBellScanAttempt(Date.now(), trigger);
    chained += 1;
    if (!continueBellBatch({
      status: result.status,
      ran: result.ran,
      packetsDone: result.assetsDone,
      previousPackets,
      watchlist,
      now: Date.now(),
      bellAt,
      chained,
      maxChain,
    })) return;
    previousPackets = result.assetsDone;
  }
}

/** Return promptly to the scheduler. Background work chains bounded batches until the bell. */
export async function wakeBellScan(now: number, trigger: string): Promise<boolean> {
  await closeOverdueBellScans(now);
  if (!dueBell(now)) return false;
  const task = () => drainBellLead(now, trigger).catch((error: unknown) => {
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


function stagesOf(value: unknown): StageMap {
  const base = emptyStages();
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const record = value as Record<string, unknown>;
  for (const id of Object.keys(base) as (keyof StageMap)[]) {
    const raw = record[id];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const stage = raw as Record<string, unknown>;
    const status = stage["status"];
    if (typeof status !== "string") continue;
    const known = base[id];
    base[id] = {
      status: status as StageMap[keyof StageMap]["status"],
      started_at: typeof stage["started_at"] === "string" ? stage["started_at"] : known.started_at,
      completed_at: typeof stage["completed_at"] === "string" ? stage["completed_at"] : known.completed_at,
      summary: typeof stage["summary"] === "string" ? stage["summary"] : known.summary,
      metrics: known.metrics,
    };
  }
  return base;
}

/** Seal expired bell work. A stage still pending is forced to a verdict. */
async function closeOverdueBellScans(now: number): Promise<void> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const at = new Date(now).toISOString();
  const due = await db.from("think_tank_cycles").select("id,slot_key,stages")
    .eq("status", "running").or("slot_key.like.london@%,slot_key.like.new_york@%")
    .lte("scheduled_for", new Date(now - 50 * 60_000).toISOString());
  if (due.error) throw new Error(due.error.message);
  for (const cycle of due.data ?? []) {
    const stages = forceStalledStageVerdicts(stagesOf(cycle.stages), at) as unknown as NonNullable<Json>;
    const closed = await db.from("think_tank_cycles").update({
      status: "failed",
      completed_at: at,
      stages,
      report_summary: "The one-hour scan catch-up window ended before completion. Stored observations are retained; no trade was placed.",
    }).eq("id", cycle.id).eq("status", "running").select("slot_key");
    if (closed.error) throw new Error(closed.error.message);
    if ((closed.data ?? []).length > 0) await reportBellProblem(cycle.slot_key, ["The scan catch-up window ended."]);
  }
  const attempts = await db.from("scan_run_attempts").update({ status: "abandoned", finished_at: new Date(now).toISOString(),
    errors: ["The attempt expired without completion."] }).eq("status", "running")
    .lte("started_at", new Date(now - 60 * 60_000).toISOString());
  if (attempts.error) throw new Error(attempts.error.message);
}
