/**
 * Two Think Tank scans a day, opened 10 minutes before each session bell.
 * Research, fact-check, QC and Chief of Staff record against public reads.
 * The external advisor is handed the same slot over /mcp/think-tank and does
 * not gate the bell. No order is placed.
 */
import { createHmac } from "node:crypto";
import { activeScan } from "@/domain/bell-scan";

import { emptyStages, preMuseStages, scoreShadowIndicators, shadowInputsFromConditions, type IndicatorShadowInput } from "@/domain/muse-qc";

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
    async dispatch(payload) {
      const { publishPositiveGrokReport } = await import("@/lib/grok-report-publisher.server");
      const id = payload["cycle_id"];
      return typeof id === "string" ? publishPositiveGrokReport(id) : { sent: false };
    },
  };
}

export async function runThinkTankCycleIfDue(now = Date.now(), io?: ThinkTankCycleIO): Promise<CycleRunResult> {
  const scan = activeScan(now);
  if (!scan) return { ran: false, slot: "", status: "idle", errors: [], webhookSent: false };
  const slot = {
    slotKey: scan.slotKey,
    scheduledFor: new Date(scan.bellMs).toISOString(),
    triggerAt: new Date(scan.scanStartMs).toISOString(),
  };
  const sourceSlot = scan.slotKey;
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
    report_summary: `Think Tank ${slot.slotKey} is running.`,
  });
  if ("duplicate" in inserted) {
    return { ran: false, slot: slot.slotKey, status: "running", errors: [], webhookSent: false };
  }

  try {
    const market = await port.runMarket(now, sourceSlot);
    const rows = await port.indicatorRows(sourceSlot);
    const samples: IndicatorShadowInput[] = shadowInputsFromConditions(rows);
    const scorecard = scoreShadowIndicators(samples, 0, at);
    const failed = !market.complete && !market.ran && market.errors.length > 0;
    const stages = preMuseStages(at, failed
      ? {
          research: "Researcher did not finish. Forced verdict: failed.",
          fact_check: "Fact Checker had no packet. Forced verdict: not applicable.",
          qc: "QC had no verified setup. Forced verdict: not applicable.",
          chief_of_staff: "Chief of Staff forced a verdict: failed. The cycle does not end undecided.",
          senior_technical_analyst_1: "Senior Technical Analyst 1 did not hold the cycle. Forced verdict: not applicable.",
        }
      : {
          research: "Researcher built the packets from the bell scan.",
          fact_check: "Fact Checker recomputed the stored evidence and corrected present values that did not match.",
          qc: "QC judged PASS or FAIL. QC did not correct a value.",
          chief_of_staff: "Chief of Staff passed or failed every setup. A pass is offered now.",
          senior_technical_analyst_1: "Senior Technical Analyst 1 reviewed in parallel. Improvements route only to the Senior Technical Advisor.",
        });
    if (failed) {
      stages.research = { ...stages.research, status: "failed" };
      stages.fact_check = { ...stages.fact_check, status: "not_applicable" };
      stages.qc = { ...stages.qc, status: "not_applicable" };
      stages.chief_of_staff = { ...stages.chief_of_staff, status: "failed" };
      stages.senior_technical_analyst_1 = { ...stages.senior_technical_analyst_1, status: "not_applicable" };
    }
    const summary = failed
      ? "The research cycle failed before the bell. Every stage has a verdict."
      : "Chief of Staff finished. Passing setups are offered now. The Senior Technical Advisor reviews after the bell.";
    await port.updateCycle(inserted.id, {
      status: failed ? "failed" : "completed",
      stages,
      raw_source_refs: sourceRefs(sourceSlot),
      live_indicator_scorecard: scorecard,
      report_summary: summary,
      completed_at: at,
    });
    if (!io) {
      const { recordCycleLearning } = await import("@/lib/learning.server");
      await recordCycleLearning({
        slot: slot.slotKey,
        passed: market.complete ? 1 : 0,
        failed: failed ? 1 : 0,
        at,
      }).catch((error: unknown) => {
        console.error("[learning]", error instanceof Error ? error.message : error);
      });
    }
    if (failed) return { ran: true, slot: slot.slotKey, status: "failed", errors: market.errors, webhookSent: false };
    const webhook = await port.dispatch({
      event: "think_tank_offered",
      slot_key: slot.slotKey,
      scheduled_for: slot.scheduledFor,
      cycle_id: inserted.id,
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
