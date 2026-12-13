import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { evaluateSafetyGate, rejectionCodeFor, type SafetyGateInput } from "@/domain/safety-gate";
import { liveSectionFailures, type LiveSectionsFacts } from "@/domain/live-sections";
import { computeConfigHash, DEFAULT_UNIFIED_CONFIG, type UnifiedTradingConfig } from "@/domain/unified-config";
import {
  activationChecklist,
  checklistPassed,
  isBuyOnlyStrategy,
  providerControlState,
  providerVenue,
  KRAKEN_CONNECTION_METHODS,
  liveSectionsInputSchema,
  readyLiveGateFacts,
  strategyLoosenProblems,
  validateLiveSections,
  DEFAULT_LIVE_SECTIONS,
} from "@/domain/live-sections";
import { etDate, parseReportFlags, reportDateIsCurrent, setFlagResolved } from "@/domain/strategy-reports";

function config(): UnifiedTradingConfig {
  const base = {
    ...DEFAULT_UNIFIED_CONFIG,
    totalCapitalUsd: 5000,
    maxAllocatedCapitalUsd: 4000,
    maxCapitalPerAgentUsd: 1000,
    maxCapitalPerStrategyUsd: 2500,
    maxPositionSizeUsd: 500,
    maxConcurrentPositions: 4,
    maxDailyExposureUsd: 2000,
    maxLossPerTradeUsd: 50,
    maxDailyLossUsd: 250,
    maxDrawdownPct: 8.5,
    minCashReservePct: 30,
    maxAssetExposureUsd: 1500,
  };
  return { ...base, configHash: computeConfigHash(base), updatedAt: null };
}

function liveInput(overrides: Partial<SafetyGateInput> = {}, sections: LiveSectionsFacts | null = readyLiveGateFacts()): SafetyGateInput {
  const environment = overrides.environment ?? "live";
  const provider = overrides.provider ?? "robinhood";
  const symbol = overrides.symbol ?? "AAPL";
  const side = overrides.side ?? "buy";
  const stakeUsd = overrides.stakeUsd ?? 200;
  const freeCashUsd = overrides.freeCashUsd === undefined ? 3120 : overrides.freeCashUsd;
  return {
    environment,
    provider,
    symbol,
    side,
    qty: 2,
    priceUsd: 100,
    stakeUsd,
    tempId: 67,
    strategyId: "11111111-1111-1111-1111-111111111111",
    strategyName: "Re-entry",
    strategyVenue: "robinhood",
    strategyPaperOnly: false,
    strategyArmed: true,
    config: config(),
    liveEnabled: true,
    liveRouteActive: true,
    globalKillSwitch: false,
    tradingState: "running",
    roleMayTrade: true,
    roleReason: null,
    authoritySatisfied: true,
    authorityDetail: "Manual approval",
    providerConnected: true,
    providerCanTrade: true,
    providerDetail: "Robinhood Agentic",
    walletLinked: true,
    ownershipVerified: true,
    equityUsd: 5000,
    freeCashUsd,
    openPositionsCount: 1,
    totalAllocatedExposureUsd: 500,
    agentExposureUsd: 200,
    strategyExposureUsd: 500,
    dailyExposureUsd: 400,
    assetExposureUsd: 300,
    dailyLossUsd: 20,
    currentDrawdownPct: 0.4,
    worstCaseLossUsd: 16,
    stopLossPct: 3.5,
    trailingStopPct: 3.5,
    isPredictionMarket: false,
    takeProfitClearsFees: true,
    takeProfitDetail: "Take-profit clears fees",
    preflightOk: true,
    preflightDetail: "Ready",
    dryRun: true,
    sectionFail: sections
      ? liveSectionFailures({ environment, provider, symbol, side, stakeUsd, freeCashUsd, sections })
      : null,
    ...overrides,
  };
}

describe("five-section live trading configuration", () => {
  it("rejects buy-only actions, missing per-trade amount, and a loose strategy", () => {
    const buyOnly = validateLiveSections({ ...readyLiveGateFacts(), strategyActions: ["buy"] }, 5000);
    expect(buyOnly.some((error) => error.includes("buy-only"))).toBe(true);
    expect(isBuyOnlyStrategy(["buy"])).toBe(true);
    expect(isBuyOnlyStrategy(["buy", "sell", "stop_loss", "take_profit"])).toBe(false);
    const missing = validateLiveSections({ ...readyLiveGateFacts(), perTradeAmountUsd: null, sizingMethod: "fixed_dollar" }, null);
    expect(missing.some((error) => error.includes("Per Trade Amount"))).toBe(true);
    expect(strategyLoosenProblems(
      { perTradeAmountUsd: 250, maxPositionSizeUsd: 250, maxDailyExposureUsd: 500, accountStopFloorPct: 3 },
      { maxStakeUsd: 400, dailyCapUsd: 800, stopLossPct: 5, trailingStopPct: 2 },
    ).length).toBeGreaterThanOrEqual(2);
  });

  it("lets Kraken and Robinhood be chosen and keeps Kalshi locked", () => {
    expect(providerControlState("kraken")).toEqual({ locked: false, clickable: true, reason: expect.stringContaining("API key") });
    expect(providerControlState("kalshi")).toMatchObject({ locked: true, clickable: false });
    expect(providerVenue("kraken")).toBe("kraken");
    expect(providerVenue("robinhood_mcp")).toBe("robinhood");
    expect(liveSectionsInputSchema.shape.providerChoice.safeParse("kraken").success).toBe(true);
    expect(liveSectionsInputSchema.shape.providerChoice.safeParse("kalshi").success).toBe(false);
    expect(validateLiveSections({ ...readyLiveGateFacts(), providerChoice: "kraken" }, 5000)).toEqual([]);
    expect(providerControlState("robinhood").clickable).toBe(true);
    expect(providerControlState("kraken").reason.toLowerCase()).not.toContain("cli");
  });

  it("offers the direct Kraken key and keeps the bridge unavailable until it is set up", () => {
    expect(KRAKEN_CONNECTION_METHODS.map((method) => [method.id, method.available])).toEqual([["direct", true], ["bridge", false]]);
  });

  it("names the chosen provider in the activation checklist", () => {
    const base = {
      providerConnected: false, accountSelected: false, eligible: true, eligibilityDetail: "Eligible.",
      environmentChoice: "live" as const, liveRouteActive: true, buyingPowerUsd: 2000, sectionErrors: [],
      strategyArmed: true, strategyPaperOnly: false, strategyName: "Re-entry", postedTemps: 1,
      globalKillSwitch: false, tradingState: "running" as const,
    };
    const kraken = activationChecklist({ ...base, sections: readyLiveGateFacts({ providerChoice: "kraken", executionMode: "autonomous" }), brokerApprovalKnown: false });
    expect(kraken.find((item) => item.id === "provider_auth")?.detail).toBe("Connect Kraken before live trading.");
    expect(kraken.find((item) => item.id === "agent_auth")).toMatchObject({ ok: false, detail: "The Kraken key is not confirmed able to trade." });
    const confirmed = activationChecklist({ ...base, providerConnected: true, accountSelected: true, sections: readyLiveGateFacts({ providerChoice: "kraken", executionMode: "autonomous" }), brokerApprovalKnown: true });
    expect(checklistPassed(confirmed)).toBe(true);
    const robinhood = activationChecklist({ ...base, sections: readyLiveGateFacts(), brokerApprovalKnown: false });
    expect(robinhood.find((item) => item.id === "provider_auth")?.detail).toBe("Connect Robinhood Agentic before live trading.");
  });

  it("builds a 12-item activation checklist", () => {
    const items = activationChecklist({
      providerConnected: true,
      accountSelected: true,
      eligible: true,
      eligibilityDetail: "Eligible.",
      environmentChoice: "live",
      liveRouteActive: true,
      buyingPowerUsd: 2000,
      sections: readyLiveGateFacts(),
      sectionErrors: [],
      strategyArmed: true,
      strategyPaperOnly: false,
      strategyName: "Re-entry",
      postedTemps: 1,
      globalKillSwitch: false,
      tradingState: "running",
      brokerApprovalKnown: false,
    });
    expect(items).toHaveLength(12);
    expect(checklistPassed(items)).toBe(true);
    const paper = activationChecklist({
      providerConnected: false,
      accountSelected: false,
      eligible: false,
      eligibilityDetail: "Not eligible.",
      environmentChoice: "paper",
      liveRouteActive: true,
      buyingPowerUsd: null,
      sections: DEFAULT_LIVE_SECTIONS,
      sectionErrors: ["missing"],
      strategyArmed: false,
      strategyPaperOnly: true,
      strategyName: null,
      postedTemps: 0,
      globalKillSwitch: true,
      tradingState: "stopped",
      brokerApprovalKnown: false,
    });
    expect(checklistPassed(paper)).toBe(false);
  });
});

describe("safety gate codes on the five-section limits", () => {
  it("passes a configured Robinhood order and rejects Kraken, permission, buying power, and consecutive losses", () => {
    const ok = evaluateSafetyGate(liveInput());
    expect(ok.passed).toBe(true);
    expect(ok.rejectionCode).toBeNull();

    const kraken = evaluateSafetyGate(liveInput({ provider: "kraken", strategyVenue: "kraken", symbol: "BTC" }));
    expect(kraken.passed).toBe(false);
    expect(kraken.rejectionCode).toBe("PROVIDER_LOCKED");

    const krakenChosen = readyLiveGateFacts({ providerChoice: "kraken" });
    const krakenOk = evaluateSafetyGate(liveInput({ provider: "kraken", strategyVenue: "kraken", symbol: "BTC" }, krakenChosen));
    expect(krakenOk.passed).toBe(true);
    const robinhoodRefused = evaluateSafetyGate(liveInput({}, krakenChosen));
    expect(robinhoodRefused.passed).toBe(false);
    expect(robinhoodRefused.rejectionCode).toBe("PROVIDER_LOCKED");
    expect(robinhoodRefused.rejectionReason).toContain("Robinhood is locked");

    const autoNoKey = evaluateSafetyGate(liveInput({ provider: "kraken", strategyVenue: "kraken", symbol: "BTC" }, readyLiveGateFacts({ providerChoice: "kraken", executionMode: "autonomous", brokerApprovalKnown: false })));
    expect(autoNoKey.rejectionCode).toBe("PERMISSION_DENIED");
    const autoKey = evaluateSafetyGate(liveInput({ provider: "kraken", strategyVenue: "kraken", symbol: "BTC" }, readyLiveGateFacts({ providerChoice: "kraken", executionMode: "autonomous", brokerApprovalKnown: true })));
    expect(autoKey.passed).toBe(true);

    const denied = evaluateSafetyGate(liveInput({}, readyLiveGateFacts({ permOpenPositions: false })));
    expect(denied.rejectionCode).toBe("PERMISSION_DENIED");

    const cash = evaluateSafetyGate(liveInput({ freeCashUsd: 10, stakeUsd: 200 }));
    expect(cash.rejectionCode).toBe("BUYING_POWER_INSUFFICIENT");

    const lockout = evaluateSafetyGate(liveInput({}, readyLiveGateFacts({ consecutiveLosses: 3, maxConsecutiveLosses: 3 })));
    expect(lockout.rejectionCode).toBe("CONSECUTIVE_LOSS_LOCKOUT");

    const sell = evaluateSafetyGate(liveInput({ side: "sell" }));
    expect(sell.passed).toBe(true);
    expect(rejectionCodeFor(null)).toBeNull();
  });

  it("wires the Robinhood equity path and the Kraken adapter to the gate", () => {
    const equity = readFileSync(new URL("../../lib/robinhood-mcp-equity.server.ts", import.meta.url), "utf8");
    const adapter = readFileSync(new URL("../../lib/robinhood.server.ts", import.meta.url), "utf8");
    const kraken = readFileSync(new URL("../../lib/kraken-venue.server.ts", import.meta.url), "utf8");
    expect(equity).toContain("runSafetyGateForOrder");
    expect(equity).toContain("runUnifiedGate");
    expect(adapter).toContain("placeLimitOrder");
    expect(adapter).toContain("side: req.side");
    const approval = readFileSync(new URL("../../lib/approval.functions.ts", import.meta.url), "utf8");
    expect(approval).toContain("runSafetyGateForOrder");
    expect(kraken).toContain("only through the approval path");
    expect(kraken).not.toContain("placeSpotOrder");
  });
});

describe("strategy reports", () => {
  it("resolves and reopens a flag without dropping the others", () => {
    const flags = parseReportFlags([
      { id: "reentry-1-7", title: "RE-ENTRY 1-7", severity: "high", symbol: "paper · SOL", detail: "Duplicate.", resolved: false },
      { id: "pullback-3", title: "PULLBACK 3", severity: "medium", symbol: "paper · AVAX", detail: "Fees.", resolved: false },
    ]);
    const resolved = setFlagResolved(flags, "reentry-1-7", true, "2026-11-26T15:00:00Z");
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.flags[0]?.resolved).toBe(true);
    expect(resolved.flags[1]?.resolved).toBe(false);
    const reopened = setFlagResolved(resolved.flags, "reentry-1-7", false, "2026-11-26T16:00:00Z");
    expect(reopened.ok && reopened.flags[0]?.resolved).toBe(false);
    expect(setFlagResolved(flags, "missing", true, "2026-11-26T15:00:00Z").ok).toBe(false);
  });

  it("keeps a 30-day ET history window", () => {
    expect(reportDateIsCurrent("2026-11-26", "2026-11-27")).toBe(true);
    expect(reportDateIsCurrent("2026-10-01", "2026-11-27")).toBe(false);
    expect(etDate(new Date("2026-11-27T04:00:00Z"))).toBe("2026-11-26");
  });

  it("matches the additive strategy report migration", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0050_live_config_and_strategy_reports.sql", import.meta.url), "utf8");
    const journal = readFileSync(new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE IF NOT EXISTS public.strategy_check_reports");
    expect(sql).toContain("ingest_strategy_check_report");
    expect(sql).toContain("GRANT ALL ON public.strategy_check_reports TO service_role");
    expect(sql).toContain("REVOKE ALL ON public.strategy_check_reports FROM PUBLIC, anon, authenticated");
    expect(sql).toContain("USING (false)");
    expect(sql).toContain("WITH CHECK (false)");
    expect(sql).toContain("GRANT EXECUTE ON FUNCTION public.ingest_strategy_check_report(jsonb) TO service_role");
    expect(sql).toContain("report_date <");
    expect(sql).not.toMatch(/DROP TABLE|ALTER COLUMN|RENAME/i);
    expect(journal).toContain("0050_live_config_and_strategy_reports");
    const functions = readFileSync(new URL("../../lib/strategy-reports.functions.ts", import.meta.url), "utf8");
    expect(functions.match(/await requireSuperAdmin\(/g)?.length).toBe(functions.match(/createServerFn\(/g)?.length);
  });
});
