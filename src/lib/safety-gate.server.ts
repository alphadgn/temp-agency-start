import { committedExposure, COMMITTED_ENTRY_STATES } from "@/domain/order-exposure";
import { evaluateSafetyGate, type GateStepResult, type SafetyGateVerdict } from "@/domain/safety-gate";
import type { TradingProvider } from "@/domain/unified-config";
import { LIVE_ROUTE_ACTIVE } from "@/domain/live-route";
import { slippageBps, strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { strategyDisplayName } from "@/domain/strategy-names";
import { takeProfitShortfall } from "@/domain/fees";
import { loadLiveSections, loadUnifiedConfig } from "@/lib/unified-config.server";

function readRules(params: unknown): StrategyRule[] {
  const raw = (params as { rules?: unknown[] } | null)?.rules;
  if (!Array.isArray(raw)) return [];
  const out: StrategyRule[] = [];
  for (const r of raw) {
    const p = strategyRuleSchema.safeParse(r);
    if (p.success) out.push(p.data);
  }
  return out;
}

export interface SafetyGateAuditRow {
  readonly id: string;
  readonly proposalId: string | null;
  readonly tempId: number | null;
  readonly strategyId: string | null;
  readonly environment: "paper" | "live";
  readonly provider: string;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly qty: number;
  readonly priceUsd: number;
  readonly stakeUsd: number;
  readonly configHash: string;
  readonly dryRun: boolean;
  readonly passed: boolean;
  readonly passedCount: number;
  readonly totalSteps: number;
  readonly failedStep: number | null;
  readonly rejectionReason: string | null;
  readonly rejectionCode: string | null;
  readonly orderRef: string | null;
  readonly steps: readonly GateStepResult[];
  readonly createdAt: string;
}

export interface EvaluateOrderGateParams {
  readonly userId: string;
  readonly proposalId?: string | null;
  readonly tempId: number | null;
  readonly environment: "paper" | "live";
  readonly provider: TradingProvider;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly qty: number;
  readonly priceUsd: number;
  readonly stakeUsd: number;
  readonly dryRun: boolean;
  readonly preflightOk?: boolean;
  readonly preflightDetail?: string;
  readonly authoritySatisfied?: boolean;
  readonly authorityDetail?: string;
  /** Who made the decision. Unstated means the server did whenever Automatic is on. */
  readonly decidedBy?: "auto" | "holder";
  readonly orderRef?: string | null;
}

/**
 * Server-side 15-Step Centralized Safety Gate orchestrator.
 * Reads live account, provider, strategy, risk, and suspension state,
 * evaluates all 15 gates fail-closed, and appends an immutable audit record.
 */
export async function runSafetyGateForOrder(
  params: EvaluateOrderGateParams,
): Promise<{ verdict: SafetyGateVerdict; audit: SafetyGateAuditRow }> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { readTradingControl } = await import("@/lib/trading-state.server");
  const { loadRosterPlan } = await import("@/lib/agency-plan.server");
  const { effectiveRole } = await import("@/domain/plan");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
  const { mcpStatus } = await import("@/lib/robinhood-mcp.server");

  const todayStart = new Date();
  todayStart.setUTCHours(0, 0, 0, 0);

  const [
    config,
    storedSections,
    control,
    plan,
    profileRes,
    appControlsRes,
    walletRes,
    armedStratRes,
    openPosRes,
    todayProposalsRes,
    todayClosedPosRes,
    committedEntriesRes,
  ] = await Promise.all([
    loadUnifiedConfig(params.userId),
    loadLiveSections(params.userId),
    readTradingControl(params.userId),
    loadRosterPlan(params.userId),
    db.from("profiles").select("live_enabled").eq("id", params.userId).maybeSingle(),
    db.from("app_controls").select("active").eq("key", "live_kill_switch").maybeSingle(),
    db.from("wallet_links").select("address").eq("user_id", params.userId).limit(1),
    db
      .from("strategies")
      .select("id,name,kind,armed,params")
      .eq("user_id", params.userId)
      .eq("armed", true)
      .maybeSingle(),
    db
      .from("positions")
      .select("proposal_id,temp_id,strategy_id,symbol,remaining_qty,entry_price", { count: "exact" })
      .eq("user_id", params.userId)
      .eq("mode", params.environment)
      .eq("status", "open"),
    db
      .from("proposals")
      .select("id,limit_cents,size,state", { count: "exact" })
      .eq("user_id", params.userId)
      .eq("mode", params.environment)
      .in("state", [...COMMITTED_ENTRY_STATES, "filled"])
      .gte("decided_at", todayStart.toISOString()),
    db
      .from("positions")
      .select("realised_usd", { count: "exact" })
      .eq("user_id", params.userId)
      .eq("mode", params.environment)
      .eq("status", "closed")
      .gte("closed_at", todayStart.toISOString()),
    db.from("proposals").select("id,temp_id,strategy_id,symbol,pair,state,size,filled_size,limit_cents", { count: "exact" })
      .eq("user_id", params.userId).eq("mode", params.environment).in("state", [...COMMITTED_ENTRY_STATES]),
  ]);

  // Provider connectivity & live balance (never fabricated).
  let providerConnected = false;
  let providerCanTrade = false;
  let providerDetail = "Not connected";
  let equityUsd: number | null = null;
  let freeCashUsd: number | null = null;

  if (params.provider === "kraken") {
    const kr = await loadKraken(params.userId).catch(() => null);
    providerConnected = Boolean(kr);
    providerCanTrade = Boolean(kr?.canTrade);
    providerDetail = kr ? `API key (${kr.accountLabel})` : "No Kraken API key stored";
    if (kr?.key) {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(kr.key).catch(() => null);
      if (book?.ok) {
        equityUsd = book.totalUsd;
        freeCashUsd = book.freeCashUsd;
      }
    }
  } else if (params.provider === "robinhood") {
    const [rh, mcp] = await Promise.all([
      loadRobinhood(params.userId).catch(() => null),
      mcpStatus(params.userId).catch(() => null),
    ]);
    providerConnected = Boolean(rh || mcp?.connected);
    providerCanTrade = Boolean(rh || mcp?.connected);
    providerDetail = mcp?.connected
      ? `Robinhood Agentic MCP (${mcp.accountLabel ?? "authorized"})`
      : rh
        ? "Robinhood Crypto API key"
        : "No Robinhood connection stored";
    if (rh) {
      const { readVenueFunds } = await import("@/lib/funds.server");
      const funds = await readVenueFunds(db, params.userId, "robinhood").catch(() => null);
      if (funds?.connected) {
        freeCashUsd = funds.availableUsd ?? funds.balanceUsd;
        equityUsd = funds.totalUsd ?? freeCashUsd;
      }
    }
  } else if (params.provider === "polymarket") {
    const { readVenueFunds } = await import("@/lib/funds.server");
    const funds = await readVenueFunds(db, params.userId, "polymarket").catch(() => null);
    providerConnected = Boolean(funds?.connected);
    providerCanTrade = Boolean(funds?.connected);
    providerDetail = funds?.reason ?? "No signing key stored";
    freeCashUsd = funds?.availableUsd ?? null;
    equityUsd = funds?.totalUsd ?? freeCashUsd;
  } else {
    providerConnected = false;
    providerCanTrade = false;
    providerDetail = "Kalshi read-only integration";
  }

  // A record that could not be read is unknown, not empty: the gate refuses.
  const { completeGateReadError, gateReadFailures, preflightWithReads } = await import("@/domain/gate-reads");
  const preflight = preflightWithReads(
    gateReadFailures({
      profile: profileRes.error,
      wallet: walletRes.error,
      armedStrategy: armedStratRes.error,
      openPositions: completeGateReadError(openPosRes),
      todayProposals: completeGateReadError(todayProposalsRes) ?? completeGateReadError(committedEntriesRes),
      todayClosedPositions: completeGateReadError(todayClosedPosRes),
    }),
    params.preflightOk ?? true,
    params.preflightDetail ??
      (params.dryRun
        ? "Dry-run pre-flight checks ready (no venue order sent)"
        : "Venue slippage and pre-flight validation passed"),
  );

  // Open exposures & daily loss.
  const openPositions = openPosRes.data ?? [];
  const baseAsset = params.symbol.toUpperCase().replace(/[-/].*$/, "");
  const exposure = committedExposure(openPositions, committedEntriesRes.data ?? [], {
    proposalId: params.proposalId ?? null, tempId: params.tempId,
    strategyId: armedStratRes.data?.id ?? null, symbol: params.symbol,
  });

  let dailyExposureUsd = 0;
  for (const pr of todayProposalsRes.data ?? []) {
    if (pr.id === params.proposalId) continue;
    dailyExposureUsd += (Number(pr.limit_cents) * Number(pr.size)) / 100;
  }

  let dailyLossUsd = 0;
  for (const closed of todayClosedPosRes.data ?? []) {
    const pnl = Number(closed.realised_usd ?? 0);
    if (pnl < 0) dailyLossUsd += Math.abs(pnl);
  }
  const todayDrawdownPct =
    equityUsd !== null && equityUsd > 0 && dailyLossUsd > 0
      ? Math.round((dailyLossUsd / equityUsd) * 10_000) / 100
      : 0;
  const { liveSectionFailures, peakToTroughDrawdownPct } = await import("@/domain/live-sections");
  const peakDrawdownPct = peakToTroughDrawdownPct(storedSections.peakEquityUsd, equityUsd) ?? 0;
  const currentDrawdownPct = Math.max(todayDrawdownPct, peakDrawdownPct);

  // Armed strategy rules.
  const armed = armedStratRes.data;
  const rules = armed ? readRules(armed.params) : [];
  const rule = rules.find((r) => r.asset.toUpperCase() === baseAsset) ?? rules[0] ?? null;
  const paramsObj = (armed?.params ?? {}) as { paper_only?: unknown; category?: string };
  const isPredictionMarket =
    params.provider === "polymarket" ||
    params.provider === "kalshi" ||
    paramsObj.category === "prediction";
  const stopLossPct = rule?.stop_loss_pct ?? null;
  const trailingStopPct = rule?.trailing_stop_pct ?? null;
  const tpProblem = rule ? takeProfitShortfall(rule.take_profit_pct, slippageBps(rule)) : null;
  const worstCaseLossUsd =
    stopLossPct !== null && stopLossPct > 0
      ? Math.round(params.stakeUsd * (stopLossPct / 100) * 100) / 100
      : params.stakeUsd;

  const role =
    params.tempId !== null
      ? effectiveRole(plan, params.tempId)
      : { trades: true, reason: "account check" };

  // A registered agent has zero trading authority unless the owner commissioned it.
  const decidedBy = params.decidedBy ?? (control.automatic ? "auto" : "holder");
  let agentProblem: string | null = null;
  if (params.environment === "live" && params.side === "buy" && decidedBy === "auto" && params.tempId !== null) {
    const { agentOrderProblem } = await import("@/domain/agent-registry");
    const { agentGateFacts } = await import("@/lib/agent-registry.server");
    agentProblem = agentOrderProblem({
      environment: params.environment,
      side: params.side,
      decidedBy,
      tempId: params.tempId,
      agent: await agentGateFacts(params.userId, params.tempId),
    });
  }

  const verdict = evaluateSafetyGate({
    environment: params.environment,
    provider: params.provider,
    symbol: params.symbol,
    side: params.side,
    qty: params.qty,
    priceUsd: params.priceUsd,
    stakeUsd: params.stakeUsd,
    tempId: params.tempId,
    strategyId: armed?.id ?? null,
    strategyName: armed ? strategyDisplayName(armed.name) : null,
    strategyVenue: rule?.venue ?? null,
    strategyPaperOnly: Boolean(paramsObj.paper_only),
    strategyArmed: Boolean(armed?.armed),
    config,
    liveEnabled: profileRes.data?.live_enabled === true,
    liveRouteActive: LIVE_ROUTE_ACTIVE,
    globalKillSwitch: appControlsRes.error ? true : appControlsRes.data?.active === true,
    tradingState: control.state,
    roleMayTrade: role.trades,
    roleReason: role.trades ? null : role.reason,
    agentProblem,
    authoritySatisfied: params.authoritySatisfied ?? (params.environment === "paper" || control.automatic),
    authorityDetail:
      params.authorityDetail ??
      (control.automatic ? "Automatic autonomous authority active" : "Manual holder approval required"),
    providerConnected,
    providerCanTrade,
    providerDetail,
    walletLinked: (walletRes.data?.length ?? 0) > 0,
    ownershipVerified: (walletRes.data?.length ?? 0) > 0,
    equityUsd,
    freeCashUsd,
    ...exposure,
    dailyExposureUsd,
    dailyLossUsd,
    currentDrawdownPct,
    worstCaseLossUsd,
    stopLossPct,
    trailingStopPct,
    isPredictionMarket,
    takeProfitClearsFees: tpProblem === null,
    takeProfitDetail: tpProblem ?? "Take-profit clears venue fees and slippage",
    preflightOk: preflight.ok,
    preflightDetail: preflight.detail,
    dryRun: params.dryRun,
    orderRef: params.orderRef ?? null,
    sectionFail: liveSectionFailures({
      environment: params.environment,
      provider: params.provider,
      symbol: params.symbol,
      side: params.side,
      stakeUsd: params.stakeUsd,
      freeCashUsd,
      sections: {
        ...storedSections,
        tradesToday: (todayProposalsRes.data ?? []).filter((pr) => pr.id !== params.proposalId).length,
        quotedSlippagePct: null,
        // Kraken has no separate broker approval: the key's trade permission is it.
        brokerApprovalKnown: params.provider === "kraken" ? providerConnected && providerCanTrade : false,
      },
    }),
  });

  const { data: inserted, error } = await db
    .from("safety_gate_decisions")
    .insert({
      user_id: params.userId,
      proposal_id: params.proposalId ?? null,
      temp_id: params.tempId,
      strategy_id: armed?.id ?? null,
      environment: params.environment,
      provider: params.provider,
      symbol: params.symbol,
      side: params.side,
      qty: params.qty,
      price_usd: params.priceUsd,
      stake_usd: params.stakeUsd,
      config_hash: verdict.configHash,
      dry_run: params.dryRun,
      passed: verdict.passed,
      passed_count: verdict.passedCount,
      total_steps: verdict.totalSteps,
      failed_step: verdict.failedStep,
      rejection_code: verdict.rejectionCode,
      rejection_reason: verdict.rejectionReason,
      order_ref: params.orderRef ?? null,
      steps: verdict.steps as unknown as never,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  const audit: SafetyGateAuditRow = {
    id: inserted.id,
    proposalId: inserted.proposal_id,
    tempId: inserted.temp_id,
    strategyId: inserted.strategy_id,
    environment: inserted.environment === "live" ? "live" : "paper",
    provider: inserted.provider,
    symbol: inserted.symbol,
    side: inserted.side === "sell" ? "sell" : "buy",
    qty: Number(inserted.qty),
    priceUsd: Number(inserted.price_usd),
    stakeUsd: Number(inserted.stake_usd),
    configHash: inserted.config_hash,
    dryRun: inserted.dry_run,
    passed: inserted.passed,
    passedCount: inserted.passed_count,
    totalSteps: inserted.total_steps,
    failedStep: inserted.failed_step,
    rejectionReason: inserted.rejection_reason,
    rejectionCode: inserted.rejection_code,
    orderRef: inserted.order_ref,
    steps: Array.isArray(inserted.steps) ? (inserted.steps as unknown as GateStepResult[]) : [],
    createdAt: inserted.created_at,
  };

  return { verdict, audit };
}

export async function listSafetyGateDecisionsFor(
  userId: string,
  limit = 12,
): Promise<readonly SafetyGateAuditRow[]> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data, error } = await db
    .from("safety_gate_decisions")
    .select("*")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);
  return (data ?? []).map((row) => ({
    id: row.id,
    proposalId: row.proposal_id,
    tempId: row.temp_id,
    strategyId: row.strategy_id,
    environment: row.environment === "live" ? "live" : "paper",
    provider: row.provider,
    symbol: row.symbol,
    side: row.side === "sell" ? "sell" : "buy",
    qty: Number(row.qty),
    priceUsd: Number(row.price_usd),
    stakeUsd: Number(row.stake_usd),
    configHash: row.config_hash,
    dryRun: row.dry_run,
    passed: row.passed,
    passedCount: row.passed_count,
    totalSteps: row.total_steps,
    failedStep: row.failed_step,
    rejectionReason: row.rejection_reason,
    rejectionCode: row.rejection_code,
    orderRef: row.order_ref,
    steps: Array.isArray(row.steps) ? (row.steps as unknown as GateStepResult[]) : [],
    createdAt: row.created_at,
  }));
}