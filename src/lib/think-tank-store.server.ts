/**
 * Service-role access to Think Tank cycles and Muse recommendations.
 * No order, holder-strategy, or kill-switch writes. A pass files a paper-only
 * setup through career-strategy-file.server. Stricken rows are updated, never deleted.
 */
import {
  applySendBackVerdict,
  asJson,
  completeMuseStage,
  emptyStages,
  failureTotalForStrike,
  handoffFor,
  scrubMusePayload,
  type LiveIndicatorScorecard,
  type RecommendationKind,
  type RecommendationStatus,
  type StageMap,
} from "@/domain/muse-qc";

type Row = Record<string, unknown>;
type DbError = { message: string; code?: string } | null;
type DbResult = { data: unknown; error: DbError };
type Query = PromiseLike<DbResult> & {
  select(columns: string): Query;
  eq(column: string, value: unknown): Query;
  in(column: string, values: readonly unknown[]): Query;
  order(column: string, options: { ascending: boolean }): Query;
  limit(count: number): Query;
  maybeSingle(): Query;
};

type Table = {
  select(columns: string): Query;
  insert(values: unknown): Query;
  update(values: unknown): Query;
};

async function db() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as { from(name: string): Table };
}

function rowsOf(data: unknown): Row[] {
  if (Array.isArray(data)) return data.filter((row): row is Row => !!row && typeof row === "object");
  if (data && typeof data === "object") return [data as Row];
  return [];
}

async function read(query: Query): Promise<Row[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return rowsOf(data);
}

function text(row: Row, key: string): string {
  const value = row[key];
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

function stageMap(value: unknown): StageMap {
  const base = emptyStages();
  if (!value || typeof value !== "object") return base;
  const raw = value as Record<string, unknown>;
  // Cycles stored before the Intern stage existed have no entry for it.
  if (!("intern" in raw)) {
    base.intern = { status: "not_applicable", started_at: null, completed_at: null, summary: "Recorded before the Intern stage existed.", metrics: {} };
  }
  for (const id of Object.keys(base) as (keyof StageMap)[]) {
    const item = raw[id];
    if (!item || typeof item !== "object") continue;
    const stage = item as Record<string, unknown>;
    const status = stage["status"];
    base[id] = {
      status:
        status === "running" ||
        status === "completed" ||
        status === "returned_for_revision" ||
        status === "blocked" ||
        status === "failed" ||
        status === "not_applicable" ||
        status === "awaiting"
          ? status
          : "pending",
      started_at: typeof stage["started_at"] === "string" ? stage["started_at"] : null,
      completed_at: typeof stage["completed_at"] === "string" ? stage["completed_at"] : null,
      summary: typeof stage["summary"] === "string" ? stage["summary"] : "",
      metrics:
        stage["metrics"] && typeof stage["metrics"] === "object"
          ? (stage["metrics"] as Record<string, number | string | null>)
          : {},
    };
  }
  return base;
}

export interface CycleRecord {
  readonly id: string;
  readonly slotKey: string;
  readonly scheduledFor: string;
  readonly startedAt: string;
  readonly completedAt: string | null;
  readonly status: string;
  readonly stages: StageMap;
  readonly rawSourceRefs: ReturnType<typeof asJson>;
  readonly liveIndicatorScorecard: ReturnType<typeof asJson> | null;
  readonly passedCount: number;
  readonly sentBackCount: number;
  readonly strickenCount: number;
  readonly museNotifiedAt: string | null;
  readonly reportSummary: string | null;
}

export interface RecommendationRecord {
  readonly id: string;
  readonly cycleId: string | null;
  readonly findingKey: string;
  readonly kind: string;
  readonly status: string;
  readonly title: string;
  readonly rationale: string;
  readonly payload: ReturnType<typeof asJson>;
  readonly comparisonEvidence: ReturnType<typeof asJson>;
  readonly failCount: number;
  readonly blockedFromReentry: boolean;
  readonly strickenAt: string | null;
  readonly liveIndicatorScorecard: ReturnType<typeof asJson> | null;
  readonly relatedFlagId: string | null;
  readonly relatedReportId: string | null;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  readonly decidedBy: string | null;
}

const CYCLE_COLS =
  "id,slot_key,scheduled_for,started_at,completed_at,status,stages,raw_source_refs,live_indicator_scorecard,passed_count,sent_back_count,stricken_count,muse_notified_at,report_summary,created_at,updated_at";
const REC_COLS =
  "id,cycle_id,finding_key,kind,status,title,rationale,payload,comparison_evidence,fail_count,blocked_from_reentry,stricken_at,live_indicator_scorecard,related_flag_id,related_report_id,created_at,decided_at,decided_by";

function cycleOf(row: Row): CycleRecord {
  return {
    id: text(row, "id"),
    slotKey: text(row, "slot_key"),
    scheduledFor: text(row, "scheduled_for"),
    startedAt: text(row, "started_at"),
    completedAt: text(row, "completed_at") || null,
    status: text(row, "status"),
    stages: stageMap(row["stages"]),
    rawSourceRefs: asJson(row["raw_source_refs"] ?? {}),
    liveIndicatorScorecard: row["live_indicator_scorecard"] == null ? null : asJson(row["live_indicator_scorecard"]),
    passedCount: Number(row["passed_count"] ?? 0),
    sentBackCount: Number(row["sent_back_count"] ?? 0),
    strickenCount: Number(row["stricken_count"] ?? 0),
    museNotifiedAt: text(row, "muse_notified_at") || null,
    reportSummary: text(row, "report_summary") || null,
  };
}

function recommendationOf(row: Row): RecommendationRecord {
  return {
    id: text(row, "id"),
    cycleId: text(row, "cycle_id") || null,
    findingKey: text(row, "finding_key"),
    kind: text(row, "kind"),
    status: text(row, "status"),
    title: text(row, "title"),
    rationale: text(row, "rationale"),
    payload: asJson(row["payload"] ?? {}),
    comparisonEvidence: asJson(row["comparison_evidence"] ?? {}),
    failCount: Number(row["fail_count"] ?? 0),
    blockedFromReentry: row["blocked_from_reentry"] === true,
    strickenAt: text(row, "stricken_at") || null,
    liveIndicatorScorecard: row["live_indicator_scorecard"] == null ? null : asJson(row["live_indicator_scorecard"]),
    relatedFlagId: text(row, "related_flag_id") || null,
    relatedReportId: text(row, "related_report_id") || null,
    createdAt: text(row, "created_at"),
    decidedAt: text(row, "decided_at") || null,
    decidedBy: text(row, "decided_by") || null,
  };
}

export async function listCycles(limit = 24): Promise<CycleRecord[]> {
  const client = await db();
  const data = await read(client.from("think_tank_cycles").select(CYCLE_COLS).order("scheduled_for", { ascending: false }).limit(limit));
  return data.map(cycleOf);
}

export async function getCycle(idOrSlot: string): Promise<CycleRecord | null> {
  const client = await db();
  const byId = await read(client.from("think_tank_cycles").select(CYCLE_COLS).eq("id", idOrSlot).limit(1));
  if (byId[0]) return cycleOf(byId[0]);
  const bySlot = await read(client.from("think_tank_cycles").select(CYCLE_COLS).eq("slot_key", idOrSlot).limit(1));
  return bySlot[0] ? cycleOf(bySlot[0]) : null;
}

export async function findCycleBySlot(slotKey: string): Promise<CycleRecord | null> {
  const client = await db();
  const rows = await read(client.from("think_tank_cycles").select(CYCLE_COLS).eq("slot_key", slotKey).limit(1));
  return rows[0] ? cycleOf(rows[0]) : null;
}

export async function insertCycle(row: Record<string, unknown>): Promise<{ id: string } | { duplicate: true }> {
  const client = await db();
  const { data, error } = await client.from("think_tank_cycles").insert(row).select("id");
  if (error) {
    if (error.code === "23505" || /duplicate|unique/i.test(error.message)) return { duplicate: true };
    throw new Error(error.message);
  }
  const id = text(rowsOf(data)[0] ?? {}, "id");
  if (!id) return { duplicate: true };
  return { id };
}

export async function updateCycle(id: string, patch: Record<string, unknown>): Promise<void> {
  const client = await db();
  const { error } = await client.from("think_tank_cycles").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) throw new Error(error.message);
  // Catch later positive QC/scorecard results too. Relay handoffs never wake xAI
  // and a delivery failure must not change a research cycle or trading behavior.
  if ("passed_count" in patch || "live_indicator_scorecard" in patch || "status" in patch) {
    try {
      const { publishPositiveGrokReport } = await import("@/lib/grok-report-publisher.server");
      await publishPositiveGrokReport(id);
    } catch { /* Original cycle remains readable for Muse; no trade side effects. */ }
  }
}

export async function listRecommendations(status?: string | null, limit = 100): Promise<RecommendationRecord[]> {
  const client = await db();
  let query = client.from("think_tank_recommendations").select(REC_COLS);
  if (status) query = query.eq("status", status);
  const data = await read(query.order("created_at", { ascending: false }).limit(limit));
  return data.map(recommendationOf);
}

export async function findRecommendation(findingKey: string, status: string): Promise<RecommendationRecord | null> {
  const client = await db();
  const rows = await read(client.from("think_tank_recommendations").select(REC_COLS).eq("finding_key", findingKey).eq("status", status).limit(1));
  return rows[0] ? recommendationOf(rows[0]) : null;
}

export async function getRecommendation(id: string): Promise<RecommendationRecord | null> {
  const client = await db();
  const rows = await read(client.from("think_tank_recommendations").select(REC_COLS).eq("id", id).limit(1));
  return rows[0] ? recommendationOf(rows[0]) : null;
}

export async function failureCountsFor(findingKey: string): Promise<number[]> {
  const client = await db();
  const rows = await read(
    client.from("think_tank_recommendations").select("fail_count,blocked_from_reentry").eq("finding_key", findingKey).limit(200),
  );
  return rows.map((row) => (row["blocked_from_reentry"] === true ? Math.max(2, Number(row["fail_count"] ?? 0)) : Number(row["fail_count"] ?? 0)));
}

async function insertRecommendation(row: Record<string, unknown>): Promise<RecommendationRecord> {
  const client = await db();
  const { data, error } = await client.from("think_tank_recommendations").insert(row).select(REC_COLS);
  if (error) throw new Error(error.message);
  const saved = rowsOf(data)[0];
  if (!saved) throw new Error("The recommendation was not stored.");
  return recommendationOf(saved);
}

async function patchRecommendation(id: string, patch: Record<string, unknown>): Promise<void> {
  const client = await db();
  const { error } = await client.from("think_tank_recommendations").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

async function reconcileStrike(findingKey: string, nowIso: string): Promise<void> {
  const total = failureTotalForStrike(await failureCountsFor(findingKey));
  if (total >= 2) await strikeFinding(findingKey, nowIso, total);
}

async function strikeFinding(findingKey: string, nowIso: string, failCount: number): Promise<void> {
  const client = await db();
  const rows = await read(
    client.from("think_tank_recommendations").select("id,status").eq("finding_key", findingKey).limit(200),
  );
  for (const row of rows) {
    const status = text(row, "status");
    if (status === "rejected" || status === "withdrawn" || status === "accepted") continue;
    await patchRecommendation(text(row, "id"), {
      status: "stricken_backtest_only",
      fail_count: failCount,
      blocked_from_reentry: true,
      stricken_at: nowIso,
    });
  }
}

export async function submitQcVerdict(input: {
  readonly cycleId: string;
  readonly findingKey: string;
  readonly verdict: "pass" | "send_back" | "no_improvement";
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly nowIso: string;
}): Promise<RecommendationRecord> {
  const prior = failureTotalForStrike(await failureCountsFor(input.findingKey));
  if (prior >= 2) {
    const kept = await insertRecommendation({
      cycle_id: input.cycleId,
      finding_key: input.findingKey,
      kind: "qc_verdict",
      status: "stricken_backtest_only",
      title: input.title,
      rationale: input.rationale,
      payload: input.payload ?? {},
      fail_count: prior,
      blocked_from_reentry: true,
      stricken_at: input.nowIso,
    });
    await reconcileStrike(input.findingKey, input.nowIso);
    await markMuseCompleted(input.cycleId, input.nowIso, "Muse QC kept a stricken finding in the record.");
    return kept;
  }
  if (input.verdict === "no_improvement") {
    const { closeMuseReviewCopy } = await import("@/lib/career-strategy-file.server");
    await closeMuseReviewCopy(input.findingKey);
    const filed = await findRecommendation(input.findingKey, "filed");
    if (!filed) throw new Error("No filed setup for that finding.");
    return filed;
  }
  if (input.verdict === "pass") {
    const { chiefPassFiling } = await import("@/domain/career-filing");
    const filing = chiefPassFiling({ findingKey: input.findingKey, title: input.title, rationale: input.rationale, payload: input.payload });
    const saved = await insertRecommendation({
      cycle_id: input.cycleId,
      finding_key: input.findingKey,
      kind: "qc_verdict",
      status: filing.status,
      title: input.title,
      rationale: input.rationale,
      payload: filing.file.setup,
      fail_count: 0,
      blocked_from_reentry: false,
    });
    await insertRecommendation({
      cycle_id: input.cycleId,
      finding_key: input.findingKey,
      kind: "report_note",
      status: filing.museCopy.status,
      title: filing.museCopy.title,
      rationale: input.rationale,
      payload: input.payload ?? {},
      fail_count: 0,
      blocked_from_reentry: false,
    });
    const { filePassedSetup } = await import("@/lib/career-strategy-file.server");
    await filePassedSetup({ recommendationId: saved.id, findingKey: input.findingKey, title: input.title, rationale: input.rationale, payload: input.payload });
    await bumpCycle(input.cycleId, { passed_count: 1 }, input.nowIso, filing.summary);
    return saved;
  }
  const strike = applySendBackVerdict(prior, input.nowIso);
  const saved = await insertRecommendation({
    cycle_id: input.cycleId,
    finding_key: input.findingKey,
    kind: "qc_verdict",
    status: strike.status,
    title: input.title,
    rationale: input.rationale,
    payload: input.payload ?? {},
    fail_count: strike.failCount,
    blocked_from_reentry: strike.blockedFromReentry,
    stricken_at: strike.strickenAt,
  });
  await reconcileStrike(input.findingKey, input.nowIso);
  await bumpCycle(
    input.cycleId,
    strike.blockedFromReentry ? { stricken_count: 1 } : { sent_back_count: 1 },
    input.nowIso,
    strike.blockedFromReentry ? "Muse QC struck the finding. It stays stored for backtesting." : "Muse QC sent the finding back.",
  );
  return saved;
}

async function bumpCycle(id: string, counts: { passed_count?: number; sent_back_count?: number; stricken_count?: number }, nowIso: string, summary: string): Promise<void> {
  const cycle = await getCycle(id);
  if (!cycle) return;
  const stages = completeMuseStage(cycle.stages, nowIso, summary);
  await updateCycle(id, {
    status: "completed",
    completed_at: nowIso,
    stages,
    report_summary: summary,
    passed_count: cycle.passedCount + (counts.passed_count ?? 0),
    sent_back_count: cycle.sentBackCount + (counts.sent_back_count ?? 0),
    stricken_count: cycle.strickenCount + (counts.stricken_count ?? 0),
  });
}

async function markMuseCompleted(id: string, nowIso: string, summary: string): Promise<void> {
  await bumpCycle(id, {}, nowIso, summary);
}

export async function recordScorecard(input: {
  readonly cycleId: string;
  readonly recommendationId: string | null;
  readonly scorecard: LiveIndicatorScorecard;
}): Promise<void> {
  if (input.recommendationId) {
    const current = await getRecommendation(input.recommendationId);
    const nextStatus: RecommendationStatus =
      current && (current.status === "pending" || current.status === "sent_back") ? "live_indicator_eval" : (current?.status as RecommendationStatus) ?? "live_indicator_eval";
    const status = current?.blockedFromReentry ? "stricken_backtest_only" : nextStatus;
    await patchRecommendation(input.recommendationId, { live_indicator_scorecard: input.scorecard, status });
  }
  const cycle = await getCycle(input.cycleId);
  if (!cycle) return;
  const stages = { ...cycle.stages, muse: { ...cycle.stages.muse, metrics: { trades_opened: 0 } } };
  await updateCycle(input.cycleId, { live_indicator_scorecard: input.scorecard, stages });
}

export async function addProposal(input: {
  readonly cycleId: string | null;
  readonly findingKey: string;
  readonly kind: RecommendationKind;
  readonly title: string;
  readonly rationale: string;
  readonly payload: unknown;
  readonly relatedFlagId?: string | null;
  readonly relatedReportId?: string | null;
}): Promise<RecommendationRecord> {
  const prior = failureTotalForStrike(await failureCountsFor(input.findingKey));
  if (prior >= 2) {
    const kept = await insertRecommendation({
      cycle_id: input.cycleId,
      finding_key: input.findingKey,
      kind: input.kind,
      status: "stricken_backtest_only",
      title: input.title,
      rationale: input.rationale,
      payload: input.payload ?? {},
      fail_count: prior,
      blocked_from_reentry: true,
      stricken_at: new Date().toISOString(),
      related_flag_id: input.relatedFlagId ?? null,
      related_report_id: input.relatedReportId ?? null,
    });
    await reconcileStrike(input.findingKey, new Date().toISOString());
    return kept;
  }
  const saved = await insertRecommendation({
    cycle_id: input.cycleId,
    finding_key: input.findingKey,
    kind: input.kind,
    status: "pending",
    title: input.title,
    rationale: input.rationale,
    payload: input.payload ?? {},
    fail_count: 0,
    blocked_from_reentry: false,
    related_flag_id: input.relatedFlagId ?? null,
    related_report_id: input.relatedReportId ?? null,
  });
  return saved;
}

export async function decideRecommendation(input: {
  readonly id: string;
  readonly decision: "accept" | "reject";
  readonly userId: string;
}): Promise<{ recommendation: RecommendationRecord; handoff: { applied: false; next: string } }> {
  const current = await getRecommendation(input.id);
  if (!current) throw new Error("Not found");
  if (current.blockedFromReentry || current.status === "stricken_backtest_only") {
    throw new Error("Stricken findings stay stored for backtesting.");
  }
  if (current.status !== "pending" && current.status !== "live_indicator_eval") throw new Error("Not found");
  const status = input.decision === "accept" ? "accepted" : "rejected";
  await patchRecommendation(input.id, { status, decided_at: new Date().toISOString(), decided_by: input.userId });
  const saved = await getRecommendation(input.id);
  if (!saved) throw new Error("Not found");
  const kind = (["qc_verdict", "recommendation", "flag_comment", "parameter_change", "knowledge_update", "report_note"] as const).includes(saved.kind as RecommendationKind)
    ? (saved.kind as RecommendationKind)
    : "recommendation";
  return { recommendation: saved, handoff: handoffFor(kind) };
}

export async function listPackets(limit = 50): Promise<Row[]> {
  const client = await db();
  return read(
    client
      .from("scan_research_packets")
      .select("id,run_id,asset,pair,researcher_status,fact_check_status,qc_status,qc_recheck_fails,base_passed,setup,created_at")
      .order("created_at", { ascending: false })
      .limit(limit),
  );
}

export async function listFlags(limit = 50): Promise<Row[]> {
  const client = await db();
  return read(
    client
      .from("senior_trader_flags")
      .select("id,flag_date,strategy,venue,area,notes,severity,status,recheck_fails,created_at")
      .order("created_at", { ascending: false })
      .limit(limit),
  );
}

export async function openFlag(input: { readonly asset: string; readonly severity: string; readonly notes: string; readonly strategy: string }): Promise<{ id: string | null }> {
  const client = await db();
  const today = new Date().toISOString().slice(0, 10);
  const { data, error } = await client
    .from("senior_trader_flags")
    .insert({
      flag_date: today,
      trade_or_setup_id: `muse:${input.asset}:${today}`.slice(0, 200),
      strategy: input.strategy.slice(0, 200),
      venue: "kraken public",
      area: "muse qc",
      notes: input.notes.slice(0, 4000),
      severity: input.severity === "high" || input.severity === "medium" ? input.severity : "low",
      status: "open",
      recheck_fails: 0,
    })
    .select("id");
  if (error) throw new Error(error.message);
  return { id: text(rowsOf(data)[0] ?? {}, "id") || null };
}

export async function listKnowledge(limit = 100): Promise<Row[]> {
  const client = await db();
  return read(
    client
      .from("strategy_knowledge")
      .select("id,venue,coin,trading_type,status,terminology,mechanics,setups_that_work,failure_patterns,updated_at")
      .order("updated_at", { ascending: false })
      .limit(limit),
  );
}

export async function listMarketConditions(limit = 40): Promise<Row[]> {
  const client = await db();
  return read(
    client
      .from("market_conditions")
      .select("id,run_id,asset,price,lean,confidence,entry_idea,invalidation,reason,created_at")
      .order("created_at", { ascending: false })
      .limit(limit),
  );
}

export async function listScorecards(limit = 50): Promise<RecommendationRecord[]> {
  const rows = await listRecommendations(null, 200);
  return rows.filter((row) => row.liveIndicatorScorecard != null).slice(0, limit);
}

export function publicCycle(cycle: CycleRecord): unknown {
  return scrubMusePayload({ ...cycle });
}

export function publicRecommendation(row: RecommendationRecord): unknown {
  return scrubMusePayload({ ...row });
}

export async function indicatorRowsForSlot(slotKey: string): Promise<{ price: number | null; spreadPct: number | null }[]> {
  const client = await db();
  const rows = await read(
    client.from("market_conditions").select("price,indicators").eq("run_id", slotKey).limit(40),
  );
  return rows.map((row) => {
    const indicators = row["indicators"];
    const checklist =
      indicators && typeof indicators === "object" ? (indicators as Record<string, unknown>)["checklist"] : null;
    const spread =
      checklist && typeof checklist === "object" ? (checklist as Record<string, unknown>)["spreadPct"] : null;
    return {
      price: typeof row["price"] === "number" ? row["price"] : row["price"] == null ? null : Number(row["price"]),
      spreadPct: typeof spread === "number" ? spread : null,
    };
  });
}
