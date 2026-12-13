import type {
  ActivationInput,
  ChecklistItem,
  LiveSectionsInput,
  LiveTradingSections,
  OrderDuration,
  SizingMethod,
} from "@/domain/live-sections";
import { liveProviderChoiceOf } from "@/domain/live-sections";

const DEFAULT_ACTIONS = ["buy", "hold", "dca", "sell", "stop_loss", "take_profit"] as const;
const DEFAULT_ORDER_TYPES = ["limit"] as const;
import {
  computeConfigHash,
  DEFAULT_UNIFIED_CONFIG,
  PROVIDERS,
  validateUnifiedConfig,
  type TradingProvider,
  type UnifiedConfigInput,
  type UnifiedTradingConfig,
} from "@/domain/unified-config";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { strategyDisplayName } from "@/domain/strategy-names";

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

function strategyKindOf(kind: string | null | undefined): "reentry" | "pullback" | "short" | "hedge_point" {
  return kind === "pullback" || kind === "short" || kind === "hedge_point" ? kind : "reentry";
}

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

function parseProviders(raw: unknown): TradingProvider[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is TradingProvider =>
    typeof v === "string" && (PROVIDERS as readonly string[]).includes(v),
  );
}

function parseNumbers(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((v) => Number(v)).filter((n) => Number.isInteger(n) && n > 0);
}

function parseStrings(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === "string" && v.length > 0);
}

function sizingOf(value: unknown): SizingMethod {
  return value === "fixed_quantity" || value === "percent_capital" ? value : "fixed_dollar";
}

function durationOf(value: unknown): OrderDuration {
  return value === "gtc" ? "gtc" : "gfd";
}

function textList(value: unknown, fallback: readonly string[]): string[] {
  const items = parseStrings(value);
  return items.length > 0 ? items : [...fallback];
}

function boolOf(value: unknown): boolean {
  return value === true;
}

export function sectionsFromRow(data: Record<string, unknown> | null): LiveTradingSections {
  if (!data) {
    return {
      maxAllocatedCapitalUsd: null,
      perTradeAmountUsd: null,
      reserveBalanceUsd: null,
      maxTotalExposureUsd: null,
      approvedInstruments: [],
      sizingMethod: "fixed_dollar",
      fixedAssetQuantity: null,
      percentOfCapital: null,
      maxDailyTrades: null,
      maxSlippagePct: null,
      orderDuration: "gfd",
      orderTypes: [...DEFAULT_ORDER_TYPES],
      strategyActions: [...DEFAULT_ACTIONS],
      accountStopFloorPct: null,
      maxConsecutiveLosses: null,
      pauseOnMaxDailyLoss: true,
      pauseOnPeakDrawdown: true,
      pauseOnConsecutiveLosses: true,
      executionMode: "manual",
      permOpenPositions: false,
      permClosePositions: false,
      permModifyOrders: false,
      permManageProtective: false,
      permExecuteStrategies: false,
      withdrawalsLocked: true,
      environmentChoice: "paper",
      providerChoice: "robinhood_mcp",
      peakEquityUsd: null,
      consecutiveLosses: 0,
      permissionsConfirmed: false,
    };
  }
  return {
    maxAllocatedCapitalUsd: numOrNull(data["max_allocated_capital_usd"]),
    perTradeAmountUsd: numOrNull(data["per_trade_amount_usd"]),
    reserveBalanceUsd: numOrNull(data["reserve_balance_usd"]),
    maxTotalExposureUsd: numOrNull(data["max_total_exposure_usd"]),
    approvedInstruments: textList(data["approved_instruments"], []),
    sizingMethod: sizingOf(data["position_sizing_method"]),
    fixedAssetQuantity: numOrNull(data["fixed_asset_quantity"]),
    percentOfCapital: numOrNull(data["percent_of_capital"]),
    maxDailyTrades: numOrNull(data["max_daily_trades"]),
    maxSlippagePct: numOrNull(data["max_slippage_pct"]),
    orderDuration: durationOf(data["order_duration"]),
    orderTypes: textList(data["order_types"], DEFAULT_ORDER_TYPES),
    strategyActions: textList(data["strategy_actions"], DEFAULT_ACTIONS),
    accountStopFloorPct: numOrNull(data["account_stop_floor_pct"]),
    maxConsecutiveLosses: numOrNull(data["max_consecutive_losses"]),
    pauseOnMaxDailyLoss: true,
    pauseOnPeakDrawdown: true,
    pauseOnConsecutiveLosses: true,
    executionMode: data["execution_mode"] === "autonomous" ? "autonomous" : "manual",
    permOpenPositions: boolOf(data["perm_open_positions"]),
    permClosePositions: boolOf(data["perm_close_positions"]),
    permModifyOrders: boolOf(data["perm_modify_orders"]),
    permManageProtective: boolOf(data["perm_manage_protective"]),
    permExecuteStrategies: boolOf(data["perm_execute_strategies"]),
    withdrawalsLocked: true,
    environmentChoice: data["environment_choice"] === "live" ? "live" : "paper",
    providerChoice: liveProviderChoiceOf(data["provider_choice"]),
    peakEquityUsd: numOrNull(data["peak_equity_usd"]),
    consecutiveLosses: Math.max(0, numOrNull(data["consecutive_losses"]) ?? 0),
    permissionsConfirmed: boolOf(data["permissions_confirmed"]),
  };
}

export async function loadLiveSections(userId: string): Promise<LiveTradingSections> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data } = await db.from("unified_trading_configs").select("*").eq("user_id", userId).maybeSingle();
  return sectionsFromRow(data);
}

export async function saveLiveSectionsFor(
  userId: string,
  input: LiveSectionsInput,
): Promise<{ ok: boolean; errors: readonly string[]; sections: LiveTradingSections; detail: string }> {
  const { validateLiveSections, providerVenue, providerLabel } = await import("@/domain/live-sections");
  const current = await loadLiveSections(userId);
  if (input.providerChoice !== current.providerChoice) {
    // The provider decides which venue may receive live orders, so it never
    // changes underneath a live account. Unknown live state counts as live.
    const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
    const { data: profile, error: profileError } = await admin.from("profiles").select("live_enabled").eq("id", userId).maybeSingle();
    if (profileError || profile?.live_enabled === true) {
      const detail = `Stop live trading before changing the provider from ${providerLabel(current.providerChoice)}.`;
      return { ok: false, errors: [detail], sections: current, detail };
    }
  }
  const venue = providerVenue(input.providerChoice);
  const candidate: LiveTradingSections = {
    ...current,
    ...input,
    pauseOnMaxDailyLoss: true,
    pauseOnPeakDrawdown: true,
    pauseOnConsecutiveLosses: true,
    withdrawalsLocked: true,
    providerChoice: input.providerChoice,
    peakEquityUsd: current.peakEquityUsd,
    consecutiveLosses: current.consecutiveLosses,
  };
  let knownEquityUsd: number | null = null;
  try {
    const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
    const { readVenueFunds } = await import("@/lib/funds.server");
    const funds = await readVenueFunds(db, userId, venue);
    if (funds?.connected) knownEquityUsd = funds.totalUsd ?? funds.availableUsd ?? null;
  } catch {
    knownEquityUsd = null;
  }
  const errors = [...validateLiveSections(candidate, knownEquityUsd)];
  if (input.maxLossPerTradeUsd !== null && input.maxDailyLossUsd !== null && input.maxLossPerTradeUsd > input.maxDailyLossUsd) {
    errors.push("Max risk per trade cannot exceed max daily loss.");
  }
  if (errors.length > 0) {
    return { ok: false, errors, sections: current, detail: errors[0] ?? "Configuration invalid." };
  }
  // The peak belongs to one account: a new provider starts its own peak.
  const priorPeak = input.providerChoice === current.providerChoice ? current.peakEquityUsd : null;
  const peakEquityUsd =
    knownEquityUsd !== null && knownEquityUsd > 0
      ? Math.max(priorPeak ?? 0, knownEquityUsd)
      : priorPeak;
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { error } = await db.from("unified_trading_configs").upsert(
    {
      user_id: userId,
      max_allocated_capital_usd: input.maxAllocatedCapitalUsd,
      per_trade_amount_usd: input.perTradeAmountUsd,
      reserve_balance_usd: input.reserveBalanceUsd,
      max_total_exposure_usd: input.maxTotalExposureUsd,
      approved_instruments: [...input.approvedInstruments],
      position_sizing_method: input.sizingMethod,
      fixed_asset_quantity: input.fixedAssetQuantity,
      percent_of_capital: input.percentOfCapital,
      max_daily_trades: input.maxDailyTrades,
      max_slippage_pct: input.maxSlippagePct,
      order_duration: input.orderDuration,
      order_types: [...input.orderTypes],
      strategy_actions: [...input.strategyActions],
      account_stop_floor_pct: input.accountStopFloorPct,
      max_consecutive_losses: input.maxConsecutiveLosses,
      pause_on_max_daily_loss: true,
      pause_on_peak_drawdown: true,
      pause_on_consecutive_losses: true,
      execution_mode: input.executionMode,
      perm_open_positions: input.permOpenPositions,
      perm_close_positions: input.permClosePositions,
      perm_modify_orders: input.permModifyOrders,
      perm_manage_protective: input.permManageProtective,
      perm_execute_strategies: input.permExecuteStrategies,
      withdrawals_locked: true,
      environment_choice: input.environmentChoice,
      provider_choice: input.providerChoice,
      peak_equity_usd: peakEquityUsd,
      permissions_confirmed: input.permissionsConfirmed,
      max_loss_per_trade_usd: input.maxLossPerTradeUsd,
      max_daily_loss_usd: input.maxDailyLossUsd,
      max_drawdown_pct: input.maxDrawdownPct,
      max_concurrent_positions: input.maxConcurrentPositions,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  );
  if (error) return { ok: false, errors: [error.message], sections: current, detail: "Could not save the live trading configuration." };
  const sections = await loadLiveSections(userId);
  return { ok: true, errors: [], sections, detail: "Live trading configuration saved. No order was sent." };
}

export async function loadUnifiedConfig(userId: string): Promise<UnifiedTradingConfig> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { data } = await db
    .from("unified_trading_configs")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) {
    const base = {
      totalCapitalUsd: DEFAULT_UNIFIED_CONFIG.totalCapitalUsd,
      maxAllocatedCapitalUsd: DEFAULT_UNIFIED_CONFIG.maxAllocatedCapitalUsd,
      maxCapitalPerAgentUsd: DEFAULT_UNIFIED_CONFIG.maxCapitalPerAgentUsd,
      maxCapitalPerStrategyUsd: DEFAULT_UNIFIED_CONFIG.maxCapitalPerStrategyUsd,
      maxPositionSizeUsd: DEFAULT_UNIFIED_CONFIG.maxPositionSizeUsd,
      maxConcurrentPositions: DEFAULT_UNIFIED_CONFIG.maxConcurrentPositions,
      maxDailyExposureUsd: DEFAULT_UNIFIED_CONFIG.maxDailyExposureUsd,
      maxLossPerTradeUsd: DEFAULT_UNIFIED_CONFIG.maxLossPerTradeUsd,
      maxDailyLossUsd: DEFAULT_UNIFIED_CONFIG.maxDailyLossUsd,
      maxDrawdownPct: DEFAULT_UNIFIED_CONFIG.maxDrawdownPct,
      minCashReservePct: DEFAULT_UNIFIED_CONFIG.minCashReservePct,
      maxAssetExposureUsd: DEFAULT_UNIFIED_CONFIG.maxAssetExposureUsd,
      suspendedProviders: DEFAULT_UNIFIED_CONFIG.suspendedProviders,
      suspendedAgents: DEFAULT_UNIFIED_CONFIG.suspendedAgents,
      suspendedStrategies: DEFAULT_UNIFIED_CONFIG.suspendedStrategies,
    };
    return { ...base, configHash: computeConfigHash(base), updatedAt: null };
  }

  const base = {
    totalCapitalUsd: numOrNull(data.total_capital_usd),
    maxAllocatedCapitalUsd: numOrNull(data.max_allocated_capital_usd),
    maxCapitalPerAgentUsd: numOrNull(data.max_capital_per_agent_usd),
    maxCapitalPerStrategyUsd: numOrNull(data.max_capital_per_strategy_usd),
    maxPositionSizeUsd: numOrNull(data.max_position_size_usd),
    maxConcurrentPositions: data.max_concurrent_positions ?? null,
    maxDailyExposureUsd: numOrNull(data.max_daily_exposure_usd),
    maxLossPerTradeUsd: numOrNull(data.max_loss_per_trade_usd),
    maxDailyLossUsd: numOrNull(data.max_daily_loss_usd),
    maxDrawdownPct: numOrNull(data.max_drawdown_pct) ?? 8.5,
    minCashReservePct: numOrNull(data.min_cash_reserve_pct) ?? 30,
    maxAssetExposureUsd: numOrNull(data.max_asset_exposure_usd),
    suspendedProviders: parseProviders(data.suspended_providers),
    suspendedAgents: parseNumbers(data.suspended_agents),
    suspendedStrategies: parseStrings(data.suspended_strategies),
  };
  const expected = computeConfigHash(base);
  return {
    ...base,
    configHash: data.config_hash || expected,
    updatedAt: data.updated_at ?? null,
  };
}

export interface StrategyQuickPatch {
  readonly strategyId: string;
  readonly stopLossPct: number;
  readonly trailingStopPct: number;
  readonly takeProfitPct: number;
  readonly spotEdgeFloorPoints: number;
}

export async function saveUnifiedConfigFor(
  userId: string,
  input: UnifiedConfigInput,
  strategyPatch?: StrategyQuickPatch | null,
): Promise<{ ok: boolean; errors: readonly string[]; config: UnifiedTradingConfig; detail: string }> {
  const current = await loadUnifiedConfig(userId);

  // Read live known equity when Kraken is connected; unknown stays null.
  let knownEquityUsd: number | null = null;
  try {
    const { loadKraken } = await import("@/lib/kraken-credentials.server");
    const stored = await loadKraken(userId);
    if (stored?.key) {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(stored.key);
      if (book.ok && book.totalUsd !== null) knownEquityUsd = book.totalUsd;
    }
  } catch {
    knownEquityUsd = null;
  }

  const errors = [...validateUnifiedConfig(input, knownEquityUsd)];
  if (strategyPatch) {
    if (!(strategyPatch.stopLossPct > 0) || !(strategyPatch.trailingStopPct > 0)) {
      errors.push("Both hard stop-loss % and trailing stop % must be greater than 0.");
    }
    if (!(strategyPatch.takeProfitPct > 0)) {
      errors.push("Take-profit % must be greater than 0.");
    }
    if (strategyPatch.spotEdgeFloorPoints < 0) {
      errors.push("Entry dip floor cannot be negative.");
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors, config: current, detail: errors[0] ?? "Configuration invalid." };
  }

  if (strategyPatch) {
    const { saveReentryVersioned } = await import("@/lib/strategy-store.server");
    const res = await saveReentryVersioned(
      userId,
      strategyPatch.strategyId,
      {
        stop_loss_pct: strategyPatch.stopLossPct,
        trailing_stop_pct: strategyPatch.trailingStopPct,
        take_profit_pct: strategyPatch.takeProfitPct,
        spot_edge_floor_points: strategyPatch.spotEdgeFloorPoints,
      },
      "holder updated strategy parameters from Unified Live Trading Configuration",
    );
    if (!res.ok) {
      return { ok: false, errors: [res.reason], config: current, detail: res.reason };
    }
  }

  const nextBase = {
    ...input,
    suspendedProviders: current.suspendedProviders,
    suspendedAgents: current.suspendedAgents,
    suspendedStrategies: current.suspendedStrategies,
  };
  const configHash = computeConfigHash(nextBase);
  const nowIso = new Date().toISOString();

  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { error } = await db.from("unified_trading_configs").upsert(
    {
      user_id: userId,
      total_capital_usd: input.totalCapitalUsd,
      max_allocated_capital_usd: input.maxAllocatedCapitalUsd,
      max_capital_per_agent_usd: input.maxCapitalPerAgentUsd,
      max_capital_per_strategy_usd: input.maxCapitalPerStrategyUsd,
      max_position_size_usd: input.maxPositionSizeUsd,
      max_concurrent_positions: input.maxConcurrentPositions,
      max_daily_exposure_usd: input.maxDailyExposureUsd,
      max_loss_per_trade_usd: input.maxLossPerTradeUsd,
      max_daily_loss_usd: input.maxDailyLossUsd,
      max_drawdown_pct: input.maxDrawdownPct,
      min_cash_reserve_pct: input.minCashReservePct,
      max_asset_exposure_usd: input.maxAssetExposureUsd,
      suspended_providers: [...current.suspendedProviders],
      suspended_agents: [...current.suspendedAgents],
      suspended_strategies: [...current.suspendedStrategies],
      config_hash: configHash,
      updated_at: nowIso,
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);

  const saved: UnifiedTradingConfig = { ...nextBase, configHash, updatedAt: nowIso };
  return {
    ok: true,
    errors: [],
    config: saved,
    detail: `Unified configuration saved (${configHash}).`,
  };
}

export async function toggleSuspensionFor(
  userId: string,
  target: { readonly kind: "provider" | "agent" | "strategy"; readonly id: string; readonly suspended: boolean },
): Promise<UnifiedTradingConfig> {
  const current = await loadUnifiedConfig(userId);
  let suspendedProviders = [...current.suspendedProviders];
  let suspendedAgents = [...current.suspendedAgents];
  let suspendedStrategies = [...current.suspendedStrategies];

  if (target.kind === "provider") {
    const p = target.id as TradingProvider;
    if ((PROVIDERS as readonly string[]).includes(p)) {
      suspendedProviders = target.suspended
        ? [...new Set([...suspendedProviders, p])]
        : suspendedProviders.filter((x) => x !== p);
    }
  } else if (target.kind === "agent") {
    const n = Number(target.id);
    if (Number.isInteger(n) && n > 0) {
      suspendedAgents = target.suspended
        ? [...new Set([...suspendedAgents, n])]
        : suspendedAgents.filter((x) => x !== n);
    }
  } else if (target.kind === "strategy") {
    suspendedStrategies = target.suspended
      ? [...new Set([...suspendedStrategies, target.id])]
      : suspendedStrategies.filter((x) => x !== target.id);
  }

  const nextBase = {
    totalCapitalUsd: current.totalCapitalUsd,
    maxAllocatedCapitalUsd: current.maxAllocatedCapitalUsd,
    maxCapitalPerAgentUsd: current.maxCapitalPerAgentUsd,
    maxCapitalPerStrategyUsd: current.maxCapitalPerStrategyUsd,
    maxPositionSizeUsd: current.maxPositionSizeUsd,
    maxConcurrentPositions: current.maxConcurrentPositions,
    maxDailyExposureUsd: current.maxDailyExposureUsd,
    maxLossPerTradeUsd: current.maxLossPerTradeUsd,
    maxDailyLossUsd: current.maxDailyLossUsd,
    maxDrawdownPct: current.maxDrawdownPct,
    minCashReservePct: current.minCashReservePct,
    maxAssetExposureUsd: current.maxAssetExposureUsd,
    suspendedProviders,
    suspendedAgents,
    suspendedStrategies,
  };
  const configHash = computeConfigHash(nextBase);
  const nowIso = new Date().toISOString();
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { error } = await db.from("unified_trading_configs").upsert(
    {
      user_id: userId,
      total_capital_usd: current.totalCapitalUsd,
      max_allocated_capital_usd: current.maxAllocatedCapitalUsd,
      max_capital_per_agent_usd: current.maxCapitalPerAgentUsd,
      max_capital_per_strategy_usd: current.maxCapitalPerStrategyUsd,
      max_position_size_usd: current.maxPositionSizeUsd,
      max_concurrent_positions: current.maxConcurrentPositions,
      max_daily_exposure_usd: current.maxDailyExposureUsd,
      max_loss_per_trade_usd: current.maxLossPerTradeUsd,
      max_daily_loss_usd: current.maxDailyLossUsd,
      max_drawdown_pct: current.maxDrawdownPct,
      min_cash_reserve_pct: current.minCashReservePct,
      max_asset_exposure_usd: current.maxAssetExposureUsd,
      suspended_providers: suspendedProviders,
      suspended_agents: suspendedAgents,
      suspended_strategies: suspendedStrategies,
      config_hash: configHash,
      updated_at: nowIso,
    },
    { onConflict: "user_id" },
  );
  if (error) throw new Error(error.message);
  return { ...nextBase, configHash, updatedAt: nowIso };
}

export interface UnifiedDashboardSnapshot {
  readonly config: UnifiedTradingConfig;
  readonly environment: {
    readonly liveEnabled: boolean;
    readonly tradingState: "running" | "paused" | "stopped";
    readonly automatic: boolean;
    readonly globalKillSwitch: boolean;
  };
  readonly balances: {
    readonly krakenConnected: boolean;
    readonly krakenCanTrade: boolean;
    readonly krakenAccountLabel: string | null;
    readonly krakenFreeCashUsd: number | null;
    readonly krakenTotalUsd: number | null;
    readonly krakenAllowedPairsCount: number | null;
    readonly robinhoodCryptoConnected: boolean;
    readonly robinhoodAgenticConnected: boolean;
    readonly robinhoodAgenticAccount: string | null;
    readonly robinhoodAgenticCapabilities: readonly string[];
    readonly robinhoodFreeCashUsd: number | null;
    readonly robinhoodTotalUsd: number | null;
  };
  readonly strategies: readonly {
    readonly id: string;
    readonly name: string;
    readonly kind: string;
    readonly armed: boolean;
    readonly paperOnly: boolean;
    readonly suspended: boolean;
    readonly editable: boolean;
    readonly stopLossPct: number | null;
    readonly trailingStopPct: number | null;
    readonly takeProfitPct: number | null;
    readonly spotEdgeFloorPoints: number | null;
    readonly maxStakeUsd: number | null;
    readonly dailyCapUsd: number | null;
  }[];
  readonly agents: readonly {
    readonly tempId: number;
    readonly desk: string;
    readonly venue: string;
    readonly active: boolean;
    readonly suspended: boolean;
    readonly openPositions: number;
    readonly exposureUsd: number;
  }[];
  readonly sections: LiveTradingSections;
  readonly checklist: readonly ChecklistItem[];
  readonly openPositions: readonly {
    readonly symbol: string;
    readonly qty: number;
    readonly venue: string;
  }[];
  readonly brokerApprovalKnown: boolean;
}

export async function readUnifiedDashboardFor(userId: string): Promise<UnifiedDashboardSnapshot> {
  const { supabaseAdmin: db } = await import("@/integrations/supabase/client.server");
  const { readTradingControl } = await import("@/lib/trading-state.server");
  const { loadKraken } = await import("@/lib/kraken-credentials.server");
  const { loadRobinhood } = await import("@/lib/robinhood-credentials.server");
  const { mcpStatus } = await import("@/lib/robinhood-mcp.server");

  const [
    config,
    control,
    profileRes,
    appControlsRes,
    krakenCred,
    rhCred,
    rhMcp,
    mcpConnRes,
    stratRes,
    assignRes,
    posRes,
    sections,
  ] = await Promise.all([
    loadUnifiedConfig(userId),
    readTradingControl(userId),
    db.from("profiles").select("live_enabled").eq("id", userId).maybeSingle(),
    db.from("app_controls").select("active").eq("key", "live_kill_switch").maybeSingle(),
    loadKraken(userId).catch(() => null),
    loadRobinhood(userId).catch(() => null),
    mcpStatus(userId).catch(() => null),
    db.from("robinhood_mcp_connections").select("capabilities").eq("user_id", userId).maybeSingle(),
    db
      .from("strategies")
      .select("id,name,kind,armed,params")
      .eq("user_id", userId)
      .order("armed", { ascending: false })
      .order("created_at", { ascending: false }),
    db
      .from("assignments")
      .select("temp_id,job,venue,active")
      .eq("user_id", userId)
      .eq("active", true)
      .order("temp_id", { ascending: true }),
    db
      .from("positions")
      .select("temp_id,symbol,remaining_qty,entry_price,venue")
      .eq("user_id", userId)
      .eq("status", "open"),
    loadLiveSections(userId),
  ]);

  let krakenFreeCashUsd: number | null = null;
  let krakenTotalUsd: number | null = null;
  if (krakenCred?.key) {
    try {
      const { readKrakenBook } = await import("@/lib/kraken-book.server");
      const book = await readKrakenBook(krakenCred.key);
      if (book.ok) {
        krakenFreeCashUsd = book.freeCashUsd;
        krakenTotalUsd = book.totalUsd;
      }
    } catch {
      /* leave null: never fabricate balance */
    }
  }

  let robinhoodFreeCashUsd: number | null = null;
  let robinhoodTotalUsd: number | null = null;
  if (rhCred) {
    try {
      const { readVenueFunds } = await import("@/lib/funds.server");
      const rhFunds = await readVenueFunds(db, userId, "robinhood");
      if (rhFunds.connected) {
        robinhoodFreeCashUsd = rhFunds.availableUsd ?? rhFunds.balanceUsd;
        robinhoodTotalUsd = rhFunds.totalUsd;
      }
    } catch {
      /* leave null: never fabricate balance */
    }
  }

  const capMap = (mcpConnRes.data?.capabilities ?? null) as Record<string, unknown> | null;
  const rhCapabilities = capMap ? Object.keys(capMap).filter((k) => Boolean(capMap[k])) : [];

  const posByTemp = new Map<number, { count: number; exposure: number }>();
  for (const p of posRes.data ?? []) {
    const cur = posByTemp.get(p.temp_id) ?? { count: 0, exposure: 0 };
    cur.count += 1;
    cur.exposure += Math.max(0, Number(p.remaining_qty) * Number(p.entry_price));
    posByTemp.set(p.temp_id, cur);
  }

  const strategies = (stratRes.data ?? []).map((s) => {
    const kind = strategyKindOf(s.kind);
    const rules = readRules(s.params);
    const first = rules[0] ?? null;
    const paramsObj = (s.params ?? {}) as { paper_only?: unknown; category?: string };
    return {
      id: s.id,
      name: strategyDisplayName(s.name),
      kind,
      armed: s.armed,
      paperOnly: Boolean(paramsObj.paper_only),
      suspended: config.suspendedStrategies.includes(s.id),
      editable: kind === "reentry" && rules.length > 0 && paramsObj.category !== "prediction",
      stopLossPct: first?.stop_loss_pct ?? null,
      trailingStopPct: first?.trailing_stop_pct ?? null,
      takeProfitPct: first?.take_profit_pct ?? null,
      spotEdgeFloorPoints: first?.spot_edge_floor_points ?? null,
      maxStakeUsd: first?.max_stake_usd ?? null,
      dailyCapUsd: first?.daily_cap_usd ?? null,
    };
  });

  const agents = (assignRes.data ?? []).map((a) => {
    const stats = posByTemp.get(a.temp_id) ?? { count: 0, exposure: 0 };
    return {
      tempId: a.temp_id,
      desk: a.job,
      venue: a.venue,
      active: a.active,
      suspended: config.suspendedAgents.includes(a.temp_id),
      openPositions: stats.count,
      exposureUsd: Math.round(stats.exposure * 100) / 100,
    };
  });

  const { holderEntryProblem } = await import("@/lib/holder-policy.server");
  const { LIVE_ROUTE_ACTIVE } = await import("@/domain/live-route");
  const { activationChecklist, strategyLoosenProblems, validateLiveSections } = await import("@/domain/live-sections");
  const onKraken = sections.providerChoice === "kraken";
  const providerBuyingPowerUsd = onKraken ? krakenFreeCashUsd : robinhoodFreeCashUsd;
  const providerEquityUsd = onKraken ? krakenTotalUsd : robinhoodFreeCashUsd;
  const providerConnected = onKraken ? Boolean(krakenCred?.key) : Boolean(rhMcp?.connected);
  // Kraken has no separate broker approval: the key's own trade permission,
  // probed when it was saved, is the exchange's authorization.
  const brokerApprovalKnown = onKraken ? Boolean(krakenCred?.key && krakenCred.canTrade) : false;
  let eligible = true;
  let eligibilityDetail = "Holder eligibility confirmed.";
  try {
    const problem = await holderEntryProblem(userId, "live");
    if (problem) {
      eligible = false;
      eligibilityDetail = problem;
    }
  } catch {
    eligible = false;
    eligibilityDetail = "Eligibility could not be confirmed.";
  }
  const armedStrategy = strategies.find((s) => s.armed) ?? null;
  const sectionErrors = [
    ...validateLiveSections(sections, providerEquityUsd),
    ...(armedStrategy
      ? strategyLoosenProblems(
          {
            perTradeAmountUsd: sections.perTradeAmountUsd,
            maxPositionSizeUsd: config.maxPositionSizeUsd,
            maxDailyExposureUsd: config.maxDailyExposureUsd,
            accountStopFloorPct: sections.accountStopFloorPct,
          },
          {
            maxStakeUsd: armedStrategy.maxStakeUsd,
            dailyCapUsd: armedStrategy.dailyCapUsd,
            stopLossPct: armedStrategy.stopLossPct,
            trailingStopPct: armedStrategy.trailingStopPct,
          },
        )
      : []),
  ];
  const checklistInput: ActivationInput = {
    providerConnected,
    accountSelected: providerConnected,
    eligible,
    eligibilityDetail,
    environmentChoice: sections.environmentChoice,
    liveRouteActive: LIVE_ROUTE_ACTIVE,
    buyingPowerUsd: providerBuyingPowerUsd,
    sections,
    sectionErrors,
    strategyArmed: Boolean(armedStrategy),
    strategyPaperOnly: Boolean(armedStrategy?.paperOnly),
    strategyName: armedStrategy?.name ?? null,
    postedTemps: agents.length,
    globalKillSwitch: appControlsRes.error ? true : appControlsRes.data?.active === true,
    tradingState: control.state,
    brokerApprovalKnown,
  };

  return {
    config,
    environment: {
      liveEnabled: profileRes.data?.live_enabled === true,
      tradingState: control.state,
      automatic: control.automatic,
      globalKillSwitch: checklistInput.globalKillSwitch,
    },
    balances: {
      krakenConnected: Boolean(krakenCred),
      krakenCanTrade: Boolean(krakenCred?.canTrade),
      krakenAccountLabel: krakenCred?.accountLabel ?? null,
      krakenFreeCashUsd,
      krakenTotalUsd,
      krakenAllowedPairsCount: krakenCred ? (krakenCred.allowlist === null ? null : krakenCred.allowlist.length) : 0,
      robinhoodCryptoConnected: Boolean(rhCred),
      robinhoodAgenticConnected: Boolean(rhMcp?.connected),
      robinhoodAgenticAccount: rhMcp?.accountLabel ?? null,
      robinhoodAgenticCapabilities: rhCapabilities,
      robinhoodFreeCashUsd,
      robinhoodTotalUsd,
    },
    strategies,
    agents,
    sections,
    checklist: activationChecklist(checklistInput),
    openPositions: (posRes.data ?? []).map((position) => ({
      symbol: position.symbol,
      qty: Number(position.remaining_qty),
      venue: position.venue,
    })),
    brokerApprovalKnown,
  };
}

export async function activateLiveFor(
  userId: string,
  supabase: import("@supabase/supabase-js").SupabaseClient<import("@/integrations/supabase/types").Database>,
): Promise<{ ok: boolean; detail: string; blockers: readonly string[] }> {
  const snap = await readUnifiedDashboardFor(userId);
  const pending = snap.checklist.filter((item) => !item.ok);
  if (pending.length > 0) {
    return { ok: false, detail: "Live trading stays off until every pre-flight check passes.", blockers: pending.map((item) => `${item.label}: ${item.detail}`) };
  }
  const { providerVenue } = await import("@/domain/live-sections");
  const venue = providerVenue(snap.sections.providerChoice);
  if (snap.sections.executionMode === "autonomous" && !snap.brokerApprovalKnown) {
    return venue === "kraken"
      ? { ok: false, detail: "Autonomous mode does not override the exchange.", blockers: ["The Kraken key is not confirmed able to trade."] }
      : { ok: false, detail: "Autonomous mode does not override Robinhood Trade Approvals.", blockers: ["Robinhood Trade Approvals are not confirmed."] };
  }
  const armed = snap.strategies.find((strategy) => strategy.armed);
  if (!armed) return { ok: false, detail: "No armed strategy.", blockers: ["Arm a strategy before activation."] };
  const { readGoLive } = await import("@/lib/go-live.server");
  const { requireBalanceConfirmation } = await import("@/lib/balance-gate.server");
  const confirmationProblem = await requireBalanceConfirmation(userId, venue);
  if (confirmationProblem) return { ok: false, detail: confirmationProblem, blockers: [confirmationProblem] };
  const ready = await readGoLive(userId, armed.id, venue);
  if (ready.blockers.length > 0) return { ok: false, detail: "Live trading was not changed.", blockers: ready.blockers };
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: ok, error } = await supabaseAdmin.rpc("go_live", {
    _user_id: userId,
    _strategy_id: armed.id,
    _venue: venue,
    _auto_exit: ready.hasExits,
    _audit: { accepted: true, source: "live_trading_activation", acknowledgments: ready.acknowledgments, caps: ready.caps, strategyName: ready.strategyName } as never,
  });
  if (error || !ok) return { ok: false, detail: "Live trading was not changed.", blockers: ["The account could not be switched on."] };
  if (snap.sections.executionMode === "manual") {
    const { applyAuthority } = await import("@/lib/authority.server");
    const turned = await applyAuthority({ supabase, userId, automatic: false, agreed: false });
    if (!turned.ok) {
      await supabaseAdmin.rpc("stop_live", { _user_id: userId, _audit: { accepted: true, source: "manual_authority_rollback" } as never });
      return { ok: false, detail: "Manual approval could not be kept, so live was switched back off.", blockers: [turned.detail] };
    }
  }
  return { ok: true, detail: "Live trading is on. Open positions were not liquidated.", blockers: [] };
}