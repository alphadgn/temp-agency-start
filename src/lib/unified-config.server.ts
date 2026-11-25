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
      .select("temp_id,remaining_qty,entry_price")
      .eq("user_id", userId)
      .eq("status", "open"),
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
  if (rhCred) {
    try {
      const { readVenueFunds } = await import("@/lib/funds.server");
      const rhFunds = await readVenueFunds(db, userId, "robinhood");
      if (rhFunds.connected) robinhoodFreeCashUsd = rhFunds.availableUsd ?? rhFunds.balanceUsd;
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

  return {
    config,
    environment: {
      liveEnabled: profileRes.data?.live_enabled === true,
      tradingState: control.state,
      automatic: control.automatic,
      globalKillSwitch: appControlsRes.error ? true : appControlsRes.data?.active === true,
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
    },
    strategies,
    agents,
  };
}