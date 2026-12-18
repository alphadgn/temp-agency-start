/**
 * Two Think Tank scans a day, opened 10 minutes before the London and New
 * York bells, including weekends and holidays. The in-app stages finish
 * before the bell. The Senior Technical Advisor does not gate the offering.
 * No order is placed.
 */
import { createHmac } from "node:crypto";

import { assembleBellStages, emptyScanFacts, forceStalledStageVerdicts, type ScanStageFacts } from "@/domain/bell-pipeline";
import { dueBell } from "@/domain/bell-run";
import type { BellSession } from "@/domain/bell-scans";
import { THINK_TANK_REPORT_MIN_TEMPS, thinkTankReportAudience, emptyStages, scoreShadowIndicators, shadowInputsFromConditions, type IndicatorShadowInput } from "@/domain/muse-qc";

export interface CycleRunResult {
  readonly ran: boolean;
  readonly slot: string;
  readonly status: string;
  readonly errors: string[];
  readonly webhookSent: boolean;
}

export interface ThinkTankCycleIO {
  findCycle(slotKey: string): Promise<{ id: string; status: string } | null>;
  insertCycle(row: Record<string, unknown>): Promise<{ id: string } | { duplicate: true }>;
  updateCycle(id: string, patch: Record<string, unknown>): Promise<void>;
  runMarket(now: number, slot: string): Promise<{ ran: boolean; errors: string[]; complete: boolean; facts: ScanStageFacts }>;
  indicatorRows(slot: string): Promise<readonly { price: number | null; spreadPct: number | null }[]>;
  dispatch(payload: Record<string, unknown>): Promise<{ sent: boolean }>;
  recordOutcome(input: {
    readonly slotKey: string;
    readonly at: string;
    readonly chiefPass: boolean;
    readonly facts: ScanStageFacts;
    readonly onTime: boolean;
  }): Promise<void>;
  /** Tells the report audience that this session's cycle is filed with a passing setup. Once per slot. */
  notifyReport(report: { slotKey: string; session: BellSession }): Promise<void>;
}

export async function dispatchMuseCycleWebhook(
  payload: Record<string, unknown>,
  env: { url?: string | null; secret?: string | null } = {},
  fetchImpl: typeof fetch = fetch,
): Promise<{ sent: boolean }> {
  const url = env.url ?? process.env["MUSE_CYCLE_WEBHOOK_URL"] ?? "";
  if (!url) return { sent: false };
  const secret = env.secret ?? process.env["MUSE_CYCLE_WEBHOOK_SECRET"] ?? "";
  const body = JSON.stringify(payload);
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (secret) {
    headers["authorization"] = `Bearer ${secret}`;
    headers["x-muse-signature"] = createHmac("sha256", secret).update(body).digest("hex");
  }
  try {
    const response = await fetchImpl(url, { method: "POST", headers, body, signal: AbortSignal.timeout(4000) });
    return { sent: response.ok };
  } catch {
    return { sent: false };
  }
}

async function defaultIo(maxPairs?: number): Promise<ThinkTankCycleIO> {
  const store = await import("@/lib/think-tank-store.server");
  return {
    async findCycle(slotKey) {
      const row = await store.findCycleBySlot(slotKey);
      return row ? { id: row.id, status: row.status } : null;
    },
    insertCycle: (row) => store.insertCycle(row),
    updateCycle: (id, patch) => store.updateCycle(id, patch),
    async runMarket(now, slot) {
      const { runMarketConditions } = await import("@/lib/market-conditions.server");
      const result = await runMarketConditions(now, { slot, ...(maxPairs ? { maxPairs } : {}) });
      return { ran: result.ran, errors: result.errors, complete: result.complete, facts: result.facts };
    },
    async recordOutcome(input) {
      const { recordCycleOutcomes } = await import("@/lib/learning-outcomes.server");
      await recordCycleOutcomes(input);
    },
    indicatorRows: (slot) => store.indicatorRowsForSlot(slot),
    async dispatch(payload) {
      const { publishPositiveGrokReport } = await import("@/lib/grok-report-publisher.server");
      const id = payload["cycle_id"];
      return typeof id === "string" ? publishPositiveGrokReport(id) : { sent: false };
    },
    async notifyReport({ slotKey, session }) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const { thinkTankCycleNotice } = await import("@/domain/notifications");
      const { adminAndSuperAdminUserIds } = await import("@/lib/admin.server");
      const { notify } = await import("@/lib/notify.server");
      const filed = await supabaseAdmin.from("think_tank_offerings").select("id", { count: "exact", head: true }).eq("slot_key", slotKey);
      const notice = thinkTankCycleNotice(session, filed.error ? null : filed.count, slotKey);
      if (!notice) return;
      // Last recorded counts only: no chain read and no ownership update from a notice.
      const holders = await supabaseAdmin.from("holder_ownership_state").select("user_id,held_count").gte("held_count", THINK_TANK_REPORT_MIN_TEMPS).order("user_id").limit(1000);
      if (holders.error) console.error("[think-tank-cycle notice]", "Holder counts could not be read; staff only.");
      for (const userId of thinkTankReportAudience(await adminAndSuperAdminUserIds(), holders.data ?? [])) {
        await notify(userId, { event: { kind: "think_tank_cycle", session }, ...notice });
      }
    },
  };
}

export async function runThinkTankCycleIfDue(now = Date.now(), io?: ThinkTankCycleIO, opts: { resume?: boolean; maxPairs?: number } = {}): Promise<CycleRunResult> {
  const due = dueBell(now);
  if (!due) return { ran: false, slot: "", status: "outside_window", errors: [], webhookSent: false };
  const slot = due;
  const sourceSlot = slot.slotKey;
  const port = io ?? (await defaultIo(opts.maxPairs));
  const existing = await port.findCycle(slot.slotKey);
  if (existing && (!opts.resume || (existing.status !== "running" && existing.status !== "failed"))) return { ran: false, slot: slot.slotKey, status: existing.status, errors: [], webhookSent: false };

  const at = new Date(now).toISOString();
  const inserted = existing ? { id: existing.id } : await port.insertCycle({
    slot_key: slot.slotKey,
    scheduled_for: slot.bellAt,
    started_at: at,
    status: "running",
    stages: emptyStages(),
    raw_source_refs: sourceRefs(sourceSlot),
    passed_count: 0,
    sent_back_count: 0,
    stricken_count: 0,
    report_summary: `Think Tank ${slot.slotKey} is running.`,
  });
  if ("duplicate" in inserted) {
    return { ran: false, slot: slot.slotKey, status: "running", errors: [], webhookSent: false };
  }

  try {
    const market = await port.runMarket(now, sourceSlot);
    if (!market.complete) {
      const status = market.ran ? "running" : "failed";
      await port.updateCycle(inserted.id, {
        status,
        report_summary: "The scan is incomplete; the next attempt resumes stored progress.",
        completed_at: status === "failed" ? at : null,
        ...(status === "failed" ? { stages: forceStalledStageVerdicts(emptyStages(), at) } : {}),
      });
      return { ran: true, slot: slot.slotKey, status, errors: market.errors, webhookSent: false };
    }
    const rows = await port.indicatorRows(sourceSlot);
    const samples: IndicatorShadowInput[] = shadowInputsFromConditions(rows);
    const scorecard = scoreShadowIndicators(samples, 0, at);
    const facts = market.facts ?? emptyScanFacts();
    const assembled = assembleBellStages(at, facts);
    assembled.stages.intern = {
      status: "completed",
      started_at: at,
      completed_at: at,
      summary: "The Intern pulled the Kraken and Robinhood feeds in parallel and checked freshness before the Researcher read them.",
      metrics: {},
    };
    const stages = forceStalledStageVerdicts(assembled.stages, at);
    if (assembled.chiefPass) {
      const { recordBellOffering } = await import("@/lib/bell-offering.server");
      for (const setup of facts.cleared) {
        await recordBellOffering({
          findingKey: setup.findingKey,
          slotKey: sourceSlot,
          title: setup.title,
          rationale: setup.rationale,
          payload: { asset: setup.asset, pair: setup.pair, verdict: "pass", price: setup.price, stop: setup.stop, target: setup.target },
          nowIso: at,
        });
      }
    }
    const errors = [...market.errors];
    try {
      await port.recordOutcome({
        slotKey: sourceSlot,
        at,
        chiefPass: assembled.chiefPass,
        facts,
        onTime: now <= Date.parse(slot.bellAt),
      });
    } catch (error) {
      errors.push(error instanceof Error ? error.message : "Outcome learning did not record.");
    }
    const failed = !market.complete && !market.ran && errors.length > 0;
    const summary = failed
      ? "The research cycle failed before the bell."
      : assembled.chiefPass
        ? "Chief of Staff filed the offering after the gating stages cleared. Senior Technical Analyst 1 does not hold the bell."
        : "Chief of Staff reviewed the scan. No setup cleared every gating stage, so nothing was offered.";
    await port.updateCycle(inserted.id, {
      status: failed ? "failed" : "awaiting_muse",
      stages,
      raw_source_refs: sourceRefs(sourceSlot),
      live_indicator_scorecard: scorecard,
      report_summary: summary,
      completed_at: failed ? at : null,
    });
    if (failed) return { ran: true, slot: slot.slotKey, status: "failed", errors, webhookSent: false };
    // One notice per session, only when a setup passed every gate. A failed notice never fails the cycle.
    if (assembled.chiefPass && facts.cleared.length > 0) {
      await port.notifyReport({ slotKey: slot.slotKey, session: slot.session }).catch((error: unknown) => {
        console.error("[think-tank-cycle notice]", error instanceof Error ? error.message : "The notice was not sent.");
      });
    }
    const webhook = await port.dispatch({
      event: "think_tank_awaiting_muse",
      slot_key: slot.slotKey,
      scheduled_for: slot.bellAt,
      cycle_id: inserted.id,
      mcp_path: "/mcp/think-tank",
    });
    if (webhook.sent) await port.updateCycle(inserted.id, { muse_notified_at: new Date().toISOString() });
    return { ran: true, slot: slot.slotKey, status: "awaiting_muse", errors, webhookSent: webhook.sent };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The cycle did not finish.";
    await port.updateCycle(inserted.id, {
      status: "failed",
      report_summary: message,
      completed_at: new Date().toISOString(),
      stages: forceStalledStageVerdicts(emptyStages(), at),
    }).catch(() => undefined);
    return { ran: true, slot: slot.slotKey, status: "failed", errors: [message], webhookSent: false };
  }
}

function sourceRefs(slotKey: string) {
  return {
    scan_research_packets: { run_id: slotKey },
    market_data_snapshots: { run_id: slotKey },
    market_conditions: { run_id: slotKey },
    strategy_knowledge: { scope: "stored topics" },
    strategy_check_reports: { scope: "latest" },
  };
}
