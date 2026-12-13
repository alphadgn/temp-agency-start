/**
 * Two Think Tank scans a day, opened 10 minutes before the London and New
 * York bells. The pipeline finishes before the bell. No order is placed.
 */
import { createHmac } from "node:crypto";

import { executePipeline, type RawSetup } from "@/domain/pipeline-run";
import { emptyStages, scoreShadowIndicators, shadowInputsFromConditions, thinkTankCycleSlot, type IndicatorShadowInput } from "@/domain/muse-qc";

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
  runMarket(now: number, slot: string): Promise<{ ran: boolean; errors: string[]; complete: boolean }>;
  indicatorRows(slot: string): Promise<readonly { price: number | null; spreadPct: number | null }[]>;
  dispatch(payload: Record<string, unknown>): Promise<{ sent: boolean }>;
  readSetups?(slot: string): Promise<readonly RawSetup[]>;
  fileOfferings?(rows: readonly { findingKey: string; title: string; rationale: string; payload: unknown; timeframe: string }[], bell: string, at: string): Promise<void>;
  recordLearning?(input: { cycleId: string; passed: number; failed: number; at: string }): Promise<void>;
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

async function defaultIo(): Promise<ThinkTankCycleIO> {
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
      const result = await runMarketConditions(now, { slot });
      return { ran: result.ran, errors: result.errors, complete: result.complete };
    },
    indicatorRows: (slot) => store.indicatorRowsForSlot(slot),
    async readSetups(slot) {
      const { readSlotSetups } = await import("@/lib/scan-research.server");
      return readSlotSetups(slot);
    },
    async fileOfferings(rows, bell, at) {
      const { filePassedSetup } = await import("@/lib/career-strategy-file.server");
      for (const row of rows) {
        await filePassedSetup({
          recommendationId: "",
          findingKey: row.findingKey,
          title: row.title,
          rationale: row.rationale,
          payload: row.payload,
          timeframe: row.timeframe,
          bell,
          nowIso: at,
        });
      }
    },
    async recordLearning(input) {
      const { recordCycleLearning } = await import("@/lib/learning-records.server");
      await recordCycleLearning(input);
    },
    async dispatch(payload) {
      const { publishPositiveGrokReport } = await import("@/lib/grok-report-publisher.server");
      const id = payload["cycle_id"];
      return typeof id === "string" ? publishPositiveGrokReport(id) : { sent: false };
    },
  };
}

export async function runThinkTankCycleIfDue(now = Date.now(), io?: ThinkTankCycleIO): Promise<CycleRunResult> {
  const slot = thinkTankCycleSlot(now);
  if (!slot.open) return { ran: false, slot: slot.slotKey, status: "not_due", errors: [], webhookSent: false };
  const sourceSlot = slot.slotKey;
  const port = io ?? (await defaultIo());
  const existing = await port.findCycle(slot.slotKey);
  if (existing) return { ran: false, slot: slot.slotKey, status: existing.status, errors: [], webhookSent: false };

  const at = new Date(now).toISOString();
  const inserted = await port.insertCycle({
    slot_key: slot.slotKey,
    scheduled_for: slot.scheduledFor,
    started_at: at,
    status: "running",
    stages: emptyStages(),
    raw_source_refs: sourceRefs(sourceSlot),
    passed_count: 0,
    sent_back_count: 0,
    stricken_count: 0,
    report_summary: `Think Tank ${slot.bell} scan ${slot.slotKey} is running.`,
  });
  if ("duplicate" in inserted) {
    return { ran: false, slot: slot.slotKey, status: "running", errors: [], webhookSent: false };
  }

  try {
    const market = await port.runMarket(now, sourceSlot);
    const rows = await port.indicatorRows(sourceSlot);
    const samples: IndicatorShadowInput[] = shadowInputsFromConditions(rows);
    const scorecard = scoreShadowIndicators(samples, 0, at);
    const setups = port.readSetups ? await port.readSetups(sourceSlot) : [];
    const failed = !market.complete && !market.ran && market.errors.length > 0;
    const pipeline = executePipeline({ at, marketFailed: failed, setups });
    const summary = failed
      ? "The research cycle failed. Every stage has a verdict."
      : `Chief of Staff finished before the ${slot.bell} bell. ${pipeline.passed} filed. Senior Technical Analyst 1 routes to the Senior Technical Advisor.`;
    await port.updateCycle(inserted.id, {
      status: failed ? "failed" : "completed",
      stages: pipeline.stages,
      raw_source_refs: sourceRefs(sourceSlot),
      live_indicator_scorecard: scorecard,
      report_summary: summary,
      passed_count: pipeline.passed,
      completed_at: at,
    });
    if (!failed && port.fileOfferings && pipeline.filings.length) {
      await port.fileOfferings(pipeline.filings, slot.bell, at);
    }
    if (port.recordLearning) {
      await port.recordLearning({ cycleId: inserted.id, passed: pipeline.passed, failed: pipeline.failed, at });
    }
    if (failed) return { ran: true, slot: slot.slotKey, status: "failed", errors: market.errors, webhookSent: false };
    const webhook = await port.dispatch({
      event: "think_tank_cycle_completed",
      slot_key: slot.slotKey,
      scheduled_for: slot.scheduledFor,
      cycle_id: inserted.id,
      bell: slot.bell,
      mcp_path: "/mcp/think-tank",
    });
    if (webhook.sent) await port.updateCycle(inserted.id, { muse_notified_at: new Date().toISOString() });
    return { ran: true, slot: slot.slotKey, status: "completed", errors: market.errors, webhookSent: webhook.sent };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The cycle did not finish.";
    await port.updateCycle(inserted.id, { status: "failed", report_summary: message, completed_at: new Date().toISOString() }).catch(() => undefined);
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
