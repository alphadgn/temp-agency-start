import { computeConfigHash, type TradingProvider, type UnifiedTradingConfig } from "./unified-config";

/** Structured code for the first failed gate. */
export function rejectionCodeFor(failed: { readonly step: number; readonly detail: string } | null): string | null {
  if (!failed) return null;
  const detail = failed.detail.toLowerCase();
  if (detail.includes("consecutive")) return "CONSECUTIVE_LOSS_LOCKOUT";
  if (detail.includes("permission denied") || detail.includes("not granted")) return "PERMISSION_DENIED";
  if (detail.includes("trade approvals")) return "BROKER_APPROVAL_REQUIRED";
  if (detail.includes("buying power") || detail.includes("free cash") || detail.includes("below stake") || detail.includes("below the stake")) {
    return "BUYING_POWER_INSUFFICIENT";
  }
  if (detail.includes("reserve")) return "RESERVE_BREACH";
  if (detail.includes("locked") || detail.includes("not a live venue")) return "PROVIDER_LOCKED";
  if (detail.includes("kill switch")) return "KILL_SWITCH";
  if (detail.includes("drawdown")) return "DRAWDOWN_LOCK";
  if (detail.includes("daily loss")) return "DAILY_LOSS_LOCK";
  if (detail.includes("approved instrument") || detail.includes("not on the approved")) return "INSTRUMENT_NOT_APPROVED";
  if (detail.includes("daily trade")) return "DAILY_TRADE_CAP";
  if (detail.includes("slippage")) return "SLIPPAGE_LIMIT";
  if (detail.includes("buy-only")) return "BUY_ONLY_REFUSED";
  if (failed.step === 8 || failed.step === 9 || failed.step === 10) return "APPLICATION_RISK_LIMIT";
  if (failed.step === 4) return "ENVIRONMENT_BLOCKED";
  if (failed.step === 5) return "PROVIDER_UNAVAILABLE";
  if (failed.step === 12) return "PERMISSION_DENIED";
  return "APPLICATION_RISK_LIMIT";
}

/**
 * Formal 15-Step Centralized Safety Gate.
 * Pure, deterministic, fail-closed: if any mandatory gate fails, subsequent
 * execution gates are blocked and the exact step and reason are recorded.
 */

export type GateStepStatus = "pass" | "fail" | "blocked";

export interface GateStepResult {
  readonly step: number;
  readonly name: string;
  readonly status: GateStepStatus;
  readonly detail: string;
}

export interface SafetyGateInput {
  readonly environment: "paper" | "live";
  readonly provider: TradingProvider;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly qty: number;
  readonly priceUsd: number;
  readonly stakeUsd: number;
  readonly tempId: number | null;
  readonly strategyId: string | null;
  readonly strategyName: string | null;
  readonly strategyVenue: string | null;
  readonly strategyPaperOnly: boolean;
  readonly strategyArmed: boolean;
  readonly config: UnifiedTradingConfig;
  /** Runtime environment & authority facts. */
  readonly liveEnabled: boolean;
  readonly liveRouteActive: boolean;
  readonly globalKillSwitch: boolean;
  readonly tradingState: "running" | "paused" | "stopped";
  readonly roleMayTrade: boolean;
  readonly roleReason: string | null;
  readonly authoritySatisfied: boolean;
  readonly authorityDetail: string;
  /** Set when the TEMP's registered agent lacks the owner's trading commission (`agentOrderProblem`). */
  readonly agentProblem?: string | null;
  /** Provider & wallet facts. */
  readonly providerConnected: boolean;
  readonly providerCanTrade: boolean;
  readonly providerDetail: string;
  readonly walletLinked: boolean;
  readonly ownershipVerified: boolean;
  /** Live balance & exposure facts (null = unknown -> fail closed for live). */
  readonly equityUsd: number | null;
  readonly freeCashUsd: number | null;
  readonly openPositionsCount: number;
  readonly totalAllocatedExposureUsd: number;
  readonly agentExposureUsd: number;
  readonly strategyExposureUsd: number;
  readonly dailyExposureUsd: number;
  readonly assetExposureUsd: number;
  readonly dailyLossUsd: number;
  readonly currentDrawdownPct: number | null;
  readonly worstCaseLossUsd: number;
  /** Risk & preflight facts. */
  readonly stopLossPct: number | null;
  readonly trailingStopPct: number | null;
  readonly isPredictionMarket: boolean;
  readonly takeProfitClearsFees: boolean;
  readonly takeProfitDetail: string;
  readonly preflightOk: boolean;
  readonly preflightDetail: string;
  /** Execution mode: dryRun stops cleanly without claiming live submission. */
  readonly dryRun: boolean;
  readonly orderRef?: string | null;
  /**
   * Extra failures from the five-section config. The caller computes them so
   * this module does not import the client-shared live-sections module.
   * Absent keeps the original 15 checks unchanged.
   */
  readonly sectionFail?: {
    readonly provider: string | null;
    readonly capital: string | null;
    readonly position: string | null;
    readonly exposure: string | null;
    readonly loss: string | null;
    readonly authority: string | null;
    readonly strategy: string | null;
    readonly preflight: string | null;
  } | null;
}

export interface SafetyGateVerdict {
  readonly passed: boolean;
  readonly passedCount: number;
  readonly totalSteps: 15;
  readonly failedStep: number | null;
  readonly rejectionReason: string | null;
  readonly rejectionCode: string | null;
  readonly configHash: string;
  readonly steps: readonly GateStepResult[];
}

const usd = (n: number) =>
  `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export function evaluateSafetyGate(input: SafetyGateInput): SafetyGateVerdict {
  const expectedHash = computeConfigHash({
    totalCapitalUsd: input.config.totalCapitalUsd,
    maxAllocatedCapitalUsd: input.config.maxAllocatedCapitalUsd,
    maxCapitalPerAgentUsd: input.config.maxCapitalPerAgentUsd,
    maxCapitalPerStrategyUsd: input.config.maxCapitalPerStrategyUsd,
    maxPositionSizeUsd: input.config.maxPositionSizeUsd,
    maxConcurrentPositions: input.config.maxConcurrentPositions,
    maxDailyExposureUsd: input.config.maxDailyExposureUsd,
    maxLossPerTradeUsd: input.config.maxLossPerTradeUsd,
    maxDailyLossUsd: input.config.maxDailyLossUsd,
    maxDrawdownPct: input.config.maxDrawdownPct,
    minCashReservePct: input.config.minCashReservePct,
    maxAssetExposureUsd: input.config.maxAssetExposureUsd,
    suspendedProviders: input.config.suspendedProviders,
    suspendedAgents: input.config.suspendedAgents,
    suspendedStrategies: input.config.suspendedStrategies,
  });
  const storedHash = input.config.configHash || expectedHash;
  const steps: GateStepResult[] = [];
  const sectionFail = input.sectionFail ?? {
    provider: null,
    capital: null,
    position: null,
    exposure: null,
    loss: null,
    authority: null,
    strategy: null,
    preflight: null,
  };

  const check = (step: number, name: string, ok: boolean, detail: string) => {
    steps.push({ step, name, status: ok ? "pass" : "fail", detail });
  };

  // 1. Agent Signal
  const agentSuspended =
    input.tempId !== null && input.config.suspendedAgents.includes(input.tempId);
  const signalValid =
    input.symbol.trim().length > 0 &&
    Number.isFinite(input.qty) &&
    input.qty > 0 &&
    Number.isFinite(input.priceUsd) &&
    input.priceUsd > 0 &&
    Number.isFinite(input.stakeUsd) &&
    input.stakeUsd > 0 &&
    !agentSuspended;
  check(
    1,
    "Agent Signal",
    signalValid,
    agentSuspended
      ? `TEMP #${input.tempId} is suspended under centralized agent controls.`
      : signalValid
        ? `${input.side.toUpperCase()} ${input.qty} ${input.symbol} @ ${usd(input.priceUsd)} (${usd(input.stakeUsd)} stake)`
        : "Signal missing valid symbol, positive quantity, price, or stake.",
  );

  // 2. Strategy Match
  const strategySuspended =
    input.strategyId !== null && input.config.suspendedStrategies.includes(input.strategyId);
  const venueMismatch =
    input.strategyVenue !== null &&
    input.strategyVenue !== "paper" &&
    input.strategyVenue !== input.provider;
  const strategyOk =
    input.strategyId !== null && input.strategyArmed && !strategySuspended && !venueMismatch && !sectionFail.strategy;
  check(
    2,
    "Strategy Match",
    strategyOk,
    !input.strategyId
      ? "No assigned strategy found for this order."
      : !input.strategyArmed
        ? `${input.strategyName ?? "Strategy"} is not armed.`
        : strategySuspended
          ? `${input.strategyName ?? "Strategy"} is suspended.`
          : venueMismatch
            ? `Strategy venue (${input.strategyVenue}) does not match provider (${input.provider}).`
            : sectionFail.strategy
              ? sectionFail.strategy
              : `${input.strategyName ?? input.strategyId} armed for ${input.provider}`,
  );

  // 3. Config Hash
  const hashMatches = storedHash === expectedHash;
  check(
    3,
    "Config Hash",
    hashMatches,
    hashMatches
      ? `Verified active unified config (${expectedHash})`
      : `Configuration hash mismatch (${storedHash} vs ${expectedHash}). Reload config.`,
  );

  // 4. Environment
  const envOk =
    input.environment === "paper"
      ? true
      : input.liveEnabled && input.liveRouteActive && !input.strategyPaperOnly;
  check(
    4,
    "Environment",
    envOk,
    input.environment === "paper"
      ? "PAPER isolated: simulated execution only, live endpoints blocked."
      : !input.liveRouteActive
        ? "Live trading route is inactive on this deployment."
        : !input.liveEnabled
          ? "Account is in PAPER mode: live execution requires explicit Go live authorization."
          : input.strategyPaperOnly
            ? "Strategy is marked PAPER ONLY and cannot execute real funds."
            : "LIVE · real funds authorized",
  );

  // 5. Provider Link
  const providerSuspended = input.config.suspendedProviders.includes(input.provider);
  const providerOk =
    !sectionFail.provider &&
    !providerSuspended &&
    (input.environment === "paper" ? true : input.providerConnected && input.providerCanTrade);
  check(
    5,
    "Provider Link",
    providerOk,
    sectionFail.provider
      ? sectionFail.provider
      : providerSuspended
      ? `${input.provider} is suspended under emergency provider controls.`
      : input.environment === "paper"
        ? `${input.provider} public market feed (paper mode)`
        : providerOk
          ? `${input.provider} connected with trading scope (${input.providerDetail})`
          : `${input.provider} unavailable or read-only: ${input.providerDetail}`,
  );

  // 6. Ownership Auth
  const ownerOk = input.walletLinked && input.ownershipVerified;
  check(
    6,
    "Ownership Auth",
    ownerOk,
    ownerOk
      ? "Linked wallet and TEMP ownership verified on-chain."
      : !input.walletLinked
        ? "No linked wallet on this account."
        : "TEMP ownership could not be verified for linked wallets.",
  );

  // 7. Free Capital & Reserve
  let capitalOk = false;
  let capitalDetail = "";
  if (input.environment === "paper") {
    capitalOk = true;
    capitalDetail = `Paper allocation covers ${usd(input.stakeUsd)} stake.`;
  } else if (input.freeCashUsd === null || input.equityUsd === null) {
    capitalOk = false;
    capitalDetail = "Live account equity or free cash is unknown (fails closed).";
  } else {
    const reserveUsd = (input.config.minCashReservePct / 100) * input.equityUsd;
    const postTradeCash = input.freeCashUsd - input.stakeUsd;
    capitalOk = input.freeCashUsd + 1e-9 >= input.stakeUsd && postTradeCash + 1e-9 >= reserveUsd;
    capitalDetail = capitalOk
      ? `${usd(input.freeCashUsd)} cash covers ${usd(input.stakeUsd)} stake (keeps >= ${input.config.minCashReservePct}% reserve / ${usd(reserveUsd)})`
      : input.freeCashUsd < input.stakeUsd
        ? `Free cash ${usd(input.freeCashUsd)} is below stake ${usd(input.stakeUsd)}.`
        : `Post-trade cash ${usd(Math.max(0, postTradeCash))} breaches ${input.config.minCashReservePct}% cash reserve (${usd(reserveUsd)}).`;
  }
  if (capitalOk && sectionFail.capital) {
    capitalOk = false;
    capitalDetail = sectionFail.capital;
  }
  check(7, "Free Capital", capitalOk, capitalDetail);

  // 8. Position Cap
  const posProblems: string[] = [];
  if (
    input.config.maxPositionSizeUsd !== null &&
    input.stakeUsd > input.config.maxPositionSizeUsd
  ) {
    posProblems.push(
      `stake ${usd(input.stakeUsd)} > max position ${usd(input.config.maxPositionSizeUsd)}`,
    );
  }
  if (
    input.config.maxCapitalPerAgentUsd !== null &&
    input.agentExposureUsd + input.stakeUsd > input.config.maxCapitalPerAgentUsd
  ) {
    posProblems.push(
      `agent exposure ${usd(input.agentExposureUsd + input.stakeUsd)} > cap ${usd(input.config.maxCapitalPerAgentUsd)}`,
    );
  }
  if (
    input.config.maxCapitalPerStrategyUsd !== null &&
    input.strategyExposureUsd + input.stakeUsd > input.config.maxCapitalPerStrategyUsd
  ) {
    posProblems.push(
      `strategy exposure ${usd(input.strategyExposureUsd + input.stakeUsd)} > cap ${usd(input.config.maxCapitalPerStrategyUsd)}`,
    );
  }
  if (
    input.config.maxConcurrentPositions !== null &&
    input.openPositionsCount >= input.config.maxConcurrentPositions
  ) {
    posProblems.push(
      `${input.openPositionsCount} open positions reached limit ${input.config.maxConcurrentPositions}`,
    );
  }
  if (sectionFail.position) posProblems.push(sectionFail.position);
  check(
    8,
    "Position Cap",
    posProblems.length === 0,
    posProblems.length === 0
      ? `Stake ${usd(input.stakeUsd)} and ${input.openPositionsCount + 1} open position(s) within caps.`
      : posProblems.join("; "),
  );

  // 9. Exposure Cap
  const expProblems: string[] = [];
  if (
    input.config.maxAllocatedCapitalUsd !== null &&
    input.totalAllocatedExposureUsd + input.stakeUsd > input.config.maxAllocatedCapitalUsd
  ) {
    expProblems.push(
      `allocated ${usd(input.totalAllocatedExposureUsd + input.stakeUsd)} > cap ${usd(input.config.maxAllocatedCapitalUsd)}`,
    );
  }
  if (
    input.config.maxDailyExposureUsd !== null &&
    input.dailyExposureUsd + input.stakeUsd > input.config.maxDailyExposureUsd
  ) {
    expProblems.push(
      `daily exposure ${usd(input.dailyExposureUsd + input.stakeUsd)} > cap ${usd(input.config.maxDailyExposureUsd)}`,
    );
  }
  if (
    input.config.maxAssetExposureUsd !== null &&
    input.assetExposureUsd + input.stakeUsd > input.config.maxAssetExposureUsd
  ) {
    expProblems.push(
      `${input.symbol} exposure ${usd(input.assetExposureUsd + input.stakeUsd)} > cap ${usd(input.config.maxAssetExposureUsd)}`,
    );
  }
  if (sectionFail.exposure) expProblems.push(sectionFail.exposure);
  check(
    9,
    "Exposure Cap",
    expProblems.length === 0,
    expProblems.length === 0
      ? `Asset (${usd(input.assetExposureUsd + input.stakeUsd)}) and daily (${usd(input.dailyExposureUsd + input.stakeUsd)}) exposure within caps.`
      : expProblems.join("; "),
  );

  // 10. Loss & Drawdown
  const lossProblems: string[] = [];
  if (
    input.config.maxLossPerTradeUsd !== null &&
    input.worstCaseLossUsd > input.config.maxLossPerTradeUsd
  ) {
    lossProblems.push(
      `worst-case loss ${usd(input.worstCaseLossUsd)} > max per trade ${usd(input.config.maxLossPerTradeUsd)}`,
    );
  }
  if (
    input.config.maxDailyLossUsd !== null &&
    input.dailyLossUsd >= input.config.maxDailyLossUsd
  ) {
    lossProblems.push(
      `daily loss lockout: ${usd(input.dailyLossUsd)} >= ${usd(input.config.maxDailyLossUsd)} limit`,
    );
  }
  if (
    input.currentDrawdownPct !== null &&
    input.currentDrawdownPct >= input.config.maxDrawdownPct
  ) {
    lossProblems.push(
      `account drawdown ${input.currentDrawdownPct.toFixed(2)}% >= ${input.config.maxDrawdownPct.toFixed(2)}% lock`,
    );
  }
  if (sectionFail.loss) lossProblems.push(sectionFail.loss);
  check(
    10,
    "Loss & Drawdown",
    lossProblems.length === 0,
    lossProblems.length === 0
      ? `Daily loss ${usd(input.dailyLossUsd)} and drawdown ${input.currentDrawdownPct === null ? "0.00%" : `${input.currentDrawdownPct.toFixed(2)}%`} below ${input.config.maxDrawdownPct}% lock.`
      : lossProblems.join("; "),
  );

  // 11. Stop-Loss Rule
  const stopsOk = input.isPredictionMarket
    ? true
    : input.stopLossPct !== null &&
      input.stopLossPct > 0 &&
      input.trailingStopPct !== null &&
      input.trailingStopPct > 0;
  const riskRuleOk = stopsOk && input.takeProfitClearsFees;
  check(
    11,
    "Stop-Loss Rule",
    riskRuleOk,
    !stopsOk
      ? "Both a hard stop-loss % and a trailing stop % are required for every spot order."
      : !input.takeProfitClearsFees
        ? input.takeProfitDetail
        : input.isPredictionMarket
          ? "Binary contract max loss bounded to premium."
          : `Hard stop ${input.stopLossPct}% + trailing ${input.trailingStopPct}% active; ${input.takeProfitDetail}`,
  );

  // 12. Trade Authority
  const authProblems: string[] = [];
  if (input.environment === "live" && input.globalKillSwitch) {
    authProblems.push("Global kill switch is active.");
  }
  if (input.environment === "live" && input.tradingState !== "running") {
    authProblems.push(`Account trading state is ${input.tradingState}.`);
  }
  if (!input.roleMayTrade) {
    authProblems.push(input.roleReason ?? "TEMP role is not authorized to trade.");
  }
  if (!input.authoritySatisfied) {
    authProblems.push(input.authorityDetail);
  }
  if (input.agentProblem) authProblems.push(input.agentProblem);
  if (sectionFail.authority) authProblems.push(sectionFail.authority);
  check(
    12,
    "Trade Authority",
    authProblems.length === 0,
    authProblems.length === 0
      ? `Running · ${input.authorityDetail}`
      : authProblems.join(" "),
  );

  // 13. Venue Pre-flight
  check(
    13,
    "Venue Pre-flight",
    input.preflightOk && !sectionFail.preflight,
    sectionFail.preflight ?? input.preflightDetail,
  );

  const priorFailed = steps.find((s) => s.status === "fail") ?? null;

  // 14. Order Submit
  if (priorFailed) {
    steps.push({
      step: 14,
      name: "Order Submit",
      status: "blocked",
      detail: `Blocked by Gate #${priorFailed.step} (${priorFailed.name}). No order sent.`,
    });
  } else {
    steps.push({
      step: 14,
      name: "Order Submit",
      status: "pass",
      detail: input.dryRun
        ? "Dry-run check complete: ready for idempotent submission (no real order placed)."
        : input.orderRef
          ? `Submitted to ${input.provider} (${input.orderRef})`
          : `Cleared for ${input.provider} submission`,
    });
  }

  // 15. Audit Ledger
  if (priorFailed) {
    steps.push({
      step: 15,
      name: "Audit Ledger",
      status: "blocked",
      detail: `Rejection logged to safety_gate_decisions (failed at Gate #${priorFailed.step}).`,
    });
  } else {
    steps.push({
      step: 15,
      name: "Audit Ledger",
      status: "pass",
      detail: input.dryRun
        ? "Dry-run audit record appended to safety_gate_decisions."
        : "Execution response recorded; positions, balances, and trade history updated.",
    });
  }

  const passedCount = steps.filter((s) => s.status === "pass").length;
  return {
    passed: priorFailed === null,
    passedCount,
    totalSteps: 15,
    failedStep: priorFailed?.step ?? null,
    rejectionReason: priorFailed ? `Gate #${priorFailed.step} (${priorFailed.name}): ${priorFailed.detail}` : null,
    rejectionCode: rejectionCodeFor(priorFailed),
    configHash: expectedHash,
    steps,
  };
}