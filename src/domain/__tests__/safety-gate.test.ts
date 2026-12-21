import { describe, expect, it } from "vitest";
import { evaluateSafetyGate, type SafetyGateInput } from "@/domain/safety-gate";
import { computeConfigHash, DEFAULT_UNIFIED_CONFIG, type UnifiedTradingConfig } from "@/domain/unified-config";

function makeConfig(overrides: Partial<UnifiedTradingConfig> = {}): UnifiedTradingConfig {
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
    ...overrides,
  };
  return {
    ...base,
    configHash: overrides.configHash ?? computeConfigHash(base),
    updatedAt: "2026-11-25T10:00:00.000Z",
  };
}

function makeValidLiveInput(overrides: Partial<SafetyGateInput> = {}): SafetyGateInput {
  return {
    environment: "live",
    provider: "kraken",
    symbol: "BTC",
    side: "buy",
    qty: 0.005,
    priceUsd: 91420,
    stakeUsd: 457.1,
    tempId: 67,
    strategyId: "11111111-1111-1111-1111-111111111111",
    strategyName: "Re-entry Dip Volatility",
    strategyVenue: "kraken",
    strategyPaperOnly: false,
    strategyArmed: true,
    config: makeConfig(),
    liveEnabled: true,
    liveRouteActive: true,
    globalKillSwitch: false,
    tradingState: "running",
    roleMayTrade: true,
    roleReason: null,
    authoritySatisfied: true,
    authorityDetail: "Automatic autonomous authority active",
    providerConnected: true,
    providerCanTrade: true,
    providerDetail: "API key verified",
    walletLinked: true,
    ownershipVerified: true,
    equityUsd: 5000,
    freeCashUsd: 3120,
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
    takeProfitDetail: "Take-profit clears venue fees and slippage",
    preflightOk: true,
    preflightDetail: "Kraken validate=true passed",
    dryRun: false,
    orderRef: "ORD-98421",
    ...overrides,
  };
}

describe("15-step centralized safety gate", () => {
  it("passes all 15 gates for a valid authorized live order", () => {
    const verdict = evaluateSafetyGate(makeValidLiveInput());
    expect(verdict.passed).toBe(true);
    expect(verdict.passedCount).toBe(15);
    expect(verdict.failedStep).toBeNull();
    expect(verdict.steps).toHaveLength(15);
    expect(verdict.steps.every((s) => s.status === "pass")).toBe(true);
  });

  it("refuses at Trade Authority when the TEMP's registered agent is not commissioned by the owner", () => {
    const verdict = evaluateSafetyGate(
      makeValidLiveInput({ agentProblem: "TEMP #67's registered agent has zero trading authority. No order was sent." }),
    );
    expect(verdict.passed).toBe(false);
    expect(verdict.failedStep).toBe(12);
    expect(verdict.rejectionReason).toMatch(/zero trading authority/);
  });

  it("blocks live execution when live trading is not explicitly enabled", () => {
    const verdict = evaluateSafetyGate(makeValidLiveInput({ liveEnabled: false }));
    expect(verdict.passed).toBe(false);
    expect(verdict.failedStep).toBe(4);
    expect(verdict.steps[13]?.status).toBe("blocked");
    expect(verdict.steps[14]?.status).toBe("blocked");
  });

  it("blocks disconnected or suspended providers", () => {
    const disconnected = evaluateSafetyGate(makeValidLiveInput({ providerConnected: false }));
    expect(disconnected.passed).toBe(false);
    expect(disconnected.failedStep).toBe(5);

    const suspended = evaluateSafetyGate(
      makeValidLiveInput({ config: makeConfig({ suspendedProviders: ["kraken"] }) }),
    );
    expect(suspended.passed).toBe(false);
    expect(suspended.failedStep).toBe(5);
  });

  it("blocks suspended agents and suspended strategies", () => {
    const agentBlocked = evaluateSafetyGate(
      makeValidLiveInput({ config: makeConfig({ suspendedAgents: [67] }) }),
    );
    expect(agentBlocked.passed).toBe(false);
    expect(agentBlocked.failedStep).toBe(1);

    const stratBlocked = evaluateSafetyGate(
      makeValidLiveInput({
        config: makeConfig({ suspendedStrategies: ["11111111-1111-1111-1111-111111111111"] }),
      }),
    );
    expect(stratBlocked.passed).toBe(false);
    expect(stratBlocked.failedStep).toBe(2);
  });

  it("rejects excessive position sizes, daily loss lockouts, drawdown locks, and missing stops", () => {
    const oversize = evaluateSafetyGate(makeValidLiveInput({ stakeUsd: 750 }));
    expect(oversize.passed).toBe(false);
    expect(oversize.failedStep).toBe(8);

    const dailyLoss = evaluateSafetyGate(makeValidLiveInput({ dailyLossUsd: 260 }));
    expect(dailyLoss.passed).toBe(false);
    expect(dailyLoss.failedStep).toBe(10);

    const drawdown = evaluateSafetyGate(makeValidLiveInput({ currentDrawdownPct: 8.6 }));
    expect(drawdown.passed).toBe(false);
    expect(drawdown.failedStep).toBe(10);

    const noTrailingStop = evaluateSafetyGate(makeValidLiveInput({ trailingStopPct: null }));
    expect(noTrailingStop.passed).toBe(false);
    expect(noTrailingStop.failedStep).toBe(11);
  });

  it("blocks live orders when the global kill switch is active or free cash violates reserve", () => {
    const killed = evaluateSafetyGate(makeValidLiveInput({ globalKillSwitch: true }));
    expect(killed.passed).toBe(false);
    expect(killed.failedStep).toBe(12);

    const reserveBreached = evaluateSafetyGate(
      makeValidLiveInput({ equityUsd: 5000, freeCashUsd: 1600, stakeUsd: 450 }),
    );
    expect(reserveBreached.passed).toBe(false);
    expect(reserveBreached.failedStep).toBe(7);
  });

  it("keeps paper mode strictly isolated even when live is disabled", () => {
    const paper = evaluateSafetyGate(
      makeValidLiveInput({
        environment: "paper",
        liveEnabled: false,
        providerConnected: false,
        providerCanTrade: false,
        equityUsd: null,
        freeCashUsd: null,
      }),
    );
    expect(paper.passed).toBe(true);
    expect(paper.steps[3]?.detail).toContain("PAPER isolated");
  });
});