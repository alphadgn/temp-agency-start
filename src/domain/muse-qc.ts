/**
 * Think Tank QC. Two bell-anchored scans a day. The in-app pipeline is
 * Researcher, Fact Checker, QC, Chief of Staff, and Senior Technical Analyst 1.
 * The Senior Technical Advisor (legacy stage id `muse`) is external and does
 * not gate the offering or the bell. Nothing here places an order.
 */
import type { StaffRole } from "@/domain/admin";
import { activeBellScan } from "@/domain/bell-scans";
import { advisorAfterBell, forceAnalystVerdict } from "@/domain/pipeline-roles";

export const THINK_TANK_REPORT_MIN_TEMPS = 10;
export const STRIKE_LIMIT = 2;

export const THINK_TANK_STAGES = [
  "intern",
  "research",
  "fact_check",
  "qc",
  "chief_of_staff",
  "senior_technical_analyst_1",
  "muse",
] as const;
export type ThinkTankStageId = (typeof THINK_TANK_STAGES)[number];

export const RECOMMENDATION_KINDS = [
  "qc_verdict",
  "recommendation",
  "flag_comment",
  "parameter_change",
  "knowledge_update",
  "report_note",
] as const;
export type RecommendationKind = (typeof RECOMMENDATION_KINDS)[number];

export const RECOMMENDATION_STATUSES = [
  "pending",
  "live_indicator_eval",
  "sent_back",
  "stricken_backtest_only",
  "accepted",
  "rejected",
  "withdrawn",
  "filed",
  "muse_review",
] as const;
export type RecommendationStatus = (typeof RECOMMENDATION_STATUSES)[number];

export const CYCLE_STATUSES = ["running", "awaiting_muse", "completed", "failed"] as const;
export type CycleStatus = (typeof CYCLE_STATUSES)[number];

export type JsonValue = null | string | number | boolean | JsonValue[] | { [key: string]: JsonValue };

export function asJson(value: unknown): JsonValue {
  if (value === null || value === undefined) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.map((item) => asJson(item));
  if (typeof value === "object") {
    const out: { [key: string]: JsonValue } = {};
    for (const [key, item] of Object.entries(value)) out[key] = asJson(item);
    return out;
  }
  return null;
}

export const STAGE_STATUSES = [
  "pending",
  "running",
  "completed",
  "returned_for_revision",
  "blocked",
  "failed",
  "not_applicable",
  "awaiting",
] as const;
export type StageStatus = (typeof STAGE_STATUSES)[number];

export interface StageRecord {
  readonly status: StageStatus;
  readonly started_at: string | null;
  readonly completed_at: string | null;
  readonly summary: string;
  readonly metrics: { readonly [key: string]: number | string | null };
}

export type StageMap = Record<ThinkTankStageId, StageRecord>;

export interface ThinkTankSlot {
  readonly slotKey: string;
  readonly scheduledFor: string;
  readonly triggerAt: string;
  readonly leadMinutes: 10;
  readonly session: "london" | "new_york";
  readonly includesWeekendsAndHolidays: true;
}

export interface SendBackResult {
  readonly status: "sent_back" | "stricken_backtest_only";
  readonly failCount: number;
  readonly blockedFromReentry: boolean;
  readonly strickenAt: string | null;
  /** Stricken rows stay stored. The rule never asks for a hard delete. */
  readonly preservedForBacktesting: true;
}

export interface LiveIndicatorScorecard {
  readonly win_rate: number;
  readonly realized_pnl: number;
  readonly drawdown: number;
  readonly stop_loss_hit_rate: number;
  readonly take_profit_hit_rate: number;
  readonly execution_vs_signal_slippage: number;
  readonly baseline_delta: number;
  readonly trades_opened: 0;
  readonly evaluated_at: string;
}

export interface IndicatorShadowInput {
  /** Public mark minus the signal price. A shadow figure, not a fill. */
  readonly markDelta: number;
  readonly stopTouched: boolean;
  readonly targetTouched: boolean;
  readonly signalPrice: number;
  readonly markPrice: number;
}

const STAGE_LABEL: Record<ThinkTankStageId, string> = {
  intern: "Intern",
  research: "Research",
  fact_check: "Fact-check",
  qc: "QC",
  chief_of_staff: "Chief of Staff",
  senior_technical_analyst_1: "Senior Technical Analyst 1",
  muse: "Senior Technical Advisor",
};

export function stageLabel(id: ThinkTankStageId): string {
  return STAGE_LABEL[id];
}

function blankStage(): StageRecord {
  return { status: "pending", started_at: null, completed_at: null, summary: "", metrics: {} };
}

export function emptyStages(): StageMap {
  return {
    intern: blankStage(),
    research: blankStage(),
    fact_check: blankStage(),
    qc: blankStage(),
    chief_of_staff: blankStage(),
    senior_technical_analyst_1: blankStage(),
    muse: blankStage(),
  };
}

/** The bell scan whose lead has started. Weekends and holidays are included. */
export function thinkTankCycleSlot(now: number): ThinkTankSlot {
  const scan = activeBellScan(now);
  return {
    slotKey: scan.slotKey,
    scheduledFor: scan.bellAt,
    triggerAt: scan.triggerAt,
    leadMinutes: 10,
    session: scan.session,
    includesWeekendsAndHolidays: true,
  };
}

export function findingKeyForAsset(asset: string): string {
  return `top20:${asset.trim().toUpperCase()}`;
}

/**
 * True when a finding_key is on the stricken set. The row stays readable
 * for backtesting; it cannot be admitted to a new Think Tank scan.
 */
export function isFindingBlockedFromThinkTank(findingKey: string, blockedKeys: ReadonlySet<string>): boolean {
  const key = findingKey.trim();
  return key.length > 0 && blockedKeys.has(key);
}

export function filterAdmittedScanAssets<T extends { readonly asset: string }>(
  rows: readonly T[],
  blockedKeys: ReadonlySet<string>,
): { readonly admitted: readonly T[]; readonly held: readonly T[] } {
  const admitted: T[] = [];
  const held: T[] = [];
  for (const row of rows) {
    if (isFindingBlockedFromThinkTank(findingKeyForAsset(row.asset), blockedKeys)) held.push(row);
    else admitted.push(row);
  }
  return { admitted, held };
}

/**
 * A send-back adds one failure for the finding_key. The count is the total
 * across cycles, so two failures in a row and two failures recorded in
 * overlapping cycles both reach the limit. At 2 the finding is stricken,
 * blocked from re-entry, and kept for backtesting.
 */
export function applySendBackVerdict(priorFailCount: number, nowIso: string): SendBackResult {
  const prior = Number.isFinite(priorFailCount) ? Math.max(0, Math.floor(priorFailCount)) : 0;
  const failCount = prior + 1;
  if (failCount >= STRIKE_LIMIT) {
    return {
      status: "stricken_backtest_only",
      failCount,
      blockedFromReentry: true,
      strickenAt: nowIso,
      preservedForBacktesting: true,
    };
  }
  return {
    status: "sent_back",
    failCount,
    blockedFromReentry: false,
    strickenAt: null,
    preservedForBacktesting: true,
  };
}

/** Sum of stored failure counts for one finding. Concurrent rows all count. */
export function totalFailures(failCounts: readonly number[]): number {
  return failCounts.reduce((sum, count) => sum + (Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0), 0);
}

/**
 * Strike total for one finding_key. Uses the larger of the highest stored
 * count and the number of failing rows, so two overlapping cycles both count.
 */
export function failureTotalForStrike(failCounts: readonly number[]): number {
  const clean = failCounts.map((count) => (Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0));
  const positives = clean.filter((count) => count > 0).length;
  const max = clean.reduce((highest, count) => Math.max(highest, count), 0);
  return Math.max(positives, max);
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function rate(value: number): boolean {
  return value >= 0 && value <= 1;
}

export function validateLiveIndicatorScorecard(
  input: unknown,
): { ok: true; scorecard: LiveIndicatorScorecard } | { ok: false; reason: string } {
  if (!input || typeof input !== "object") return { ok: false, reason: "Scorecard is missing." };
  const row = input as Record<string, unknown>;
  const winRate = finite(row["win_rate"]);
  const realized = finite(row["realized_pnl"]);
  const drawdown = finite(row["drawdown"]);
  const stopRate = finite(row["stop_loss_hit_rate"]);
  const targetRate = finite(row["take_profit_hit_rate"]);
  const slippage = finite(row["execution_vs_signal_slippage"]);
  const baseline = finite(row["baseline_delta"]);
  const opened = row["trades_opened"];
  const evaluated = row["evaluated_at"];
  if (winRate === null || !rate(winRate)) return { ok: false, reason: "win_rate must be between 0 and 1." };
  if (realized === null) return { ok: false, reason: "realized_pnl must be a finite number." };
  if (drawdown === null || drawdown < 0) return { ok: false, reason: "drawdown must be zero or greater." };
  if (stopRate === null || !rate(stopRate)) return { ok: false, reason: "stop_loss_hit_rate must be between 0 and 1." };
  if (targetRate === null || !rate(targetRate)) return { ok: false, reason: "take_profit_hit_rate must be between 0 and 1." };
  if (slippage === null || slippage < 0) return { ok: false, reason: "execution_vs_signal_slippage must be zero or greater." };
  if (baseline === null) return { ok: false, reason: "baseline_delta must be a finite number." };
  if (opened !== 0) return { ok: false, reason: "trades_opened must be 0. This evaluation does not open a trade." };
  if (typeof evaluated !== "string" || Number.isNaN(Date.parse(evaluated))) {
    return { ok: false, reason: "evaluated_at must be a timestamp." };
  }
  return {
    ok: true,
    scorecard: {
      win_rate: winRate,
      realized_pnl: realized,
      drawdown,
      stop_loss_hit_rate: stopRate,
      take_profit_hit_rate: targetRate,
      execution_vs_signal_slippage: slippage,
      baseline_delta: baseline,
      trades_opened: 0,
      evaluated_at: new Date(evaluated).toISOString(),
    },
  };
}

/**
 * Shadow scorecard from public indicator marks. The result always has
 * trades_opened 0: the inputs are already-observed marks, not orders.
 */
/** Spread on a public snapshot becomes slippage. Mark delta stays 0 until a later closed reading is supplied. No trade is opened. */
export function shadowInputsFromConditions(
  rows: readonly { readonly price: number | null; readonly spreadPct: number | null }[],
): IndicatorShadowInput[] {
  return rows.map((row) => {
    const price = row.price !== null && Number.isFinite(row.price) ? row.price : 0;
    const spread = row.spreadPct !== null && Number.isFinite(row.spreadPct) ? row.spreadPct : 0;
    const mark = price === 0 ? 0 : price * (1 + spread / 100);
    return { markDelta: 0, stopTouched: false, targetTouched: false, signalPrice: price, markPrice: mark };
  });
}

export function scoreShadowIndicators(
  inputs: readonly IndicatorShadowInput[],
  baselinePnl: number,
  evaluatedAt: string,
): LiveIndicatorScorecard {
  const n = inputs.length;
  let wins = 0;
  let stops = 0;
  let targets = 0;
  let pnl = 0;
  let slipSum = 0;
  let slipN = 0;
  let equity = 0;
  let peak = 0;
  let drawdown = 0;
  for (const sample of inputs) {
    const delta = Number.isFinite(sample.markDelta) ? sample.markDelta : 0;
    if (delta > 0) wins += 1;
    if (sample.stopTouched) stops += 1;
    if (sample.targetTouched) targets += 1;
    pnl += delta;
    equity += delta;
    if (equity > peak) peak = equity;
    const drop = peak - equity;
    if (drop > drawdown) drawdown = drop;
    if (Number.isFinite(sample.signalPrice) && sample.signalPrice !== 0 && Number.isFinite(sample.markPrice)) {
      slipSum += Math.abs(sample.markPrice - sample.signalPrice) / Math.abs(sample.signalPrice);
      slipN += 1;
    }
  }
  const baseline = Number.isFinite(baselinePnl) ? baselinePnl : 0;
  const scorecard: LiveIndicatorScorecard = {
    win_rate: n === 0 ? 0 : wins / n,
    realized_pnl: pnl,
    drawdown,
    stop_loss_hit_rate: n === 0 ? 0 : stops / n,
    take_profit_hit_rate: n === 0 ? 0 : targets / n,
    execution_vs_signal_slippage: slipN === 0 ? 0 : slipSum / slipN,
    baseline_delta: pnl - baseline,
    trades_opened: 0,
    evaluated_at: evaluatedAt,
  };
  const checked = validateLiveIndicatorScorecard(scorecard);
  if (!checked.ok) {
    return {
      win_rate: 0,
      realized_pnl: 0,
      drawdown: 0,
      stop_loss_hit_rate: 0,
      take_profit_hit_rate: 0,
      execution_vs_signal_slippage: 0,
      baseline_delta: 0,
      trades_opened: 0,
      evaluated_at: evaluatedAt,
    };
  }
  return checked.scorecard;
}

/**
 * In-app stages for a filed cycle, including the Intern. Analyst 1 is forced
 * to a verdict and does not hold the offering. The Advisor stays outside it.
 */
export function preMuseStages(
  at: string,
  summaries: Partial<Record<Exclude<ThinkTankStageId, "muse">, string>>,
  options: { readonly analystStalled?: boolean } = {},
): StageMap {
  const stages = emptyStages();
  for (const id of ["intern", "research", "fact_check", "qc", "chief_of_staff"] as const) {
    stages[id] = {
      status: "completed",
      started_at: at,
      completed_at: at,
      summary: summaries[id] ?? "",
      metrics: {},
    };
  }
  const analyst = forceAnalystVerdict(options.analystStalled === true);
  stages.senior_technical_analyst_1 = {
    status: analyst.status,
    started_at: at,
    completed_at: at,
    summary: summaries.senior_technical_analyst_1 ?? analyst.summary,
    metrics: { holdsOffering: 0, holdsBell: 0 },
  };
  const advisor = advisorAfterBell();
  stages.muse = {
    status: advisor.status,
    started_at: null,
    completed_at: null,
    summary: advisor.summary,
    metrics: { holdsOffering: 0, holdsBell: 0 },
  };
  return stages;
}

export function completeMuseStage(stages: StageMap, at: string, summary: string): StageMap {
  return {
    ...stages,
    muse: {
      status: "completed",
      started_at: stages.muse.started_at ?? at,
      completed_at: at,
      summary,
      metrics: stages.muse.metrics,
    },
  };
}

export function canViewThinkTankReports(input: {
  readonly authenticated: boolean;
  readonly role: StaffRole | null;
  readonly heldTemps: number | null;
}): boolean {
  if (input.role === "admin" || input.role === "super_admin") return true;
  if (!input.authenticated) return false;
  if (input.heldTemps === null || !Number.isFinite(input.heldTemps)) return false;
  return input.heldTemps >= THINK_TANK_REPORT_MIN_TEMPS;
}

/**
 * Who is told a cycle report is ready: admins, plus holders whose last recorded
 * count is at least the page minimum. An unread count (null) is never treated
 * as holding. The page itself still checks ownership when it is opened.
 */
export function thinkTankReportAudience(
  staffIds: Iterable<string>,
  holdings: readonly { readonly user_id: string; readonly held_count: number | null }[],
): string[] {
  const ids = new Set<string>(staffIds);
  for (const row of holdings) {
    if (row.held_count !== null && Number.isFinite(row.held_count) && row.held_count >= THINK_TANK_REPORT_MIN_TEMPS) ids.add(row.user_id);
  }
  return [...ids];
}

export const MUSE_READ_TOOLS = [
  "list_think_tank_cycles",
  "get_think_tank_cycle",
  "list_strategy_check_reports",
  "get_strategy_check_report",
  "list_market_conditions",
  "list_think_tank_packets",
  "list_chief_of_staff_flags",
  "list_knowledge_topics",
  "list_recommendations",
  "list_live_indicator_scorecards",
] as const;

export const MUSE_PROPOSE_TOOLS = [
  "submit_muse_qc_verdict",
  "record_live_indicator_scorecard",
  "submit_recommendation",
  "comment_on_flag",
  "propose_parameter_change",
  "propose_knowledge_update",
  "open_flag",
] as const;

export const MUSE_TOOLS = [...MUSE_READ_TOOLS, ...MUSE_PROPOSE_TOOLS] as const;
export type MuseToolName = (typeof MUSE_TOOLS)[number];

const READ_ONLY = new Set<string>(MUSE_READ_TOOLS);

export function isMuseReadTool(name: string): boolean {
  return READ_ONLY.has(name);
}

const DENY_NAME = [
  "place_order",
  "approve_order",
  "cancel_order",
  "place_spot_order",
  "go_live",
  "set_trading_state",
  "settradingstate",
  "set_strategy_params",
  "setstrategyparams",
  "save_reentry_versioned",
  "savereentryversioned",
  "raw_sql",
  "execute_sql",
  "hard_delete",
  "delete_row",
  "set_live_route",
  "set_kill_switch",
];

function compactName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9_]/g, "");
}

/** Refuses order, kill-switch, strategy-write, delete, and raw SQL tool calls. */
export function museToolDenied(name: string, args: unknown): string | null {
  const compact = compactName(name);
  if (DENY_NAME.some((blocked) => compact === blocked || compact.includes(blocked))) {
    return "That tool is not available on the Think Tank MCP.";
  }
  const blob = JSON.stringify(args ?? {}).toLowerCase();
  if (/"sql"|raw_sql|execute_sql|hard_delete|place_order|go_live|settradingstate|set_strategy_params|savereentryversioned|live_route_active|live_kill_switch|app_controls/.test(blob)) {
    return "That argument is not available on the Think Tank MCP.";
  }
  return null;
}

const DROP_KEYS = /^(email|wallet|address|api_key|apikey|secret|password|credential|private_key|privatekey|authorization)$/i;

export function scrubMuseText(value: string): string {
  return value
    .replace(/0x[a-fA-F0-9]{8,}/g, "[redacted]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]")
    .replace(/(api[_-]?key|secret|token|password|credential)\s*[:=]\s*\S+/gi, "$1=[redacted]")
    .slice(0, 500);
}

export function scrubMusePayload(value: unknown): unknown {
  if (typeof value === "string") return scrubMuseText(value);
  if (Array.isArray(value)) return value.map((item) => scrubMusePayload(item));
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (DROP_KEYS.test(key)) continue;
    out[key] = scrubMusePayload(item);
  }
  return out;
}

export function handoffFor(kind: RecommendationKind): { readonly applied: false; readonly next: string } {
  if (kind === "parameter_change" || kind === "knowledge_update") {
    return {
      applied: false,
      next: "Stored as runtime offering data after Chief validation. This does not edit code, arm a strategy, or place an order.",
    };
  }
  return { applied: false, next: "Accepted for review. Nothing is applied automatically." };
}
