import { z } from "zod";

/**
 * Five-section Live Trading Configuration.
 * Pure checks for capital, execution, risk, permissions, activation, and the
 * extra safety-gate failures those sections add. One provider is chosen:
 * Robinhood Agentic or Kraken. Kalshi cannot be selected. A live order for a
 * venue other than the chosen provider is refused. Strategy actions are never
 * buy-only. Withdrawals stay locked.
 */

/** The providers a holder may choose for live trading. */
export const LIVE_PROVIDER_CHOICES = ["robinhood_mcp", "kraken"] as const;
export type LiveProviderChoice = (typeof LIVE_PROVIDER_CHOICES)[number];

export function liveProviderChoiceOf(value: unknown): LiveProviderChoice {
  return value === "kraken" ? "kraken" : "robinhood_mcp";
}

/** The venue whose orders the chosen provider allows. */
export function providerVenue(choice: LiveProviderChoice): "robinhood" | "kraken" {
  return choice === "kraken" ? "kraken" : "robinhood";
}

export function providerLabel(choice: LiveProviderChoice): string {
  return choice === "kraken" ? "Kraken" : "Robinhood Agentic";
}

/**
 * How Kraken can be reached. A connection method is never a permission:
 * every method ends at the same decision step and the same safety gate.
 * The bridge stays unavailable until a reachable address is saved and its
 * tools are verified.
 */
export interface KrakenConnectionMethod {
  readonly id: "direct" | "bridge";
  readonly label: string;
  readonly available: boolean;
  readonly detail: string;
}

export const KRAKEN_CONNECTION_METHODS: readonly KrakenConnectionMethod[] = [
  { id: "direct", label: "Direct API key", available: true, detail: "Orders are signed with your saved Kraken key. The key cannot withdraw." },
  { id: "bridge", label: "MCP / CLI bridge", available: false, detail: "Not set up. No reachable bridge address is saved, so nothing is sent this way." },
];

export const SIZING_METHODS = ["fixed_dollar", "fixed_quantity", "percent_capital"] as const;
export type SizingMethod = (typeof SIZING_METHODS)[number];

export const ORDER_DURATIONS = ["gfd", "gtc"] as const;
export type OrderDuration = (typeof ORDER_DURATIONS)[number];

export const FULL_STRATEGY_ACTIONS = ["buy", "hold", "dca", "sell", "stop_loss", "take_profit"] as const;
export type StrategyAction = (typeof FULL_STRATEGY_ACTIONS)[number];

/** Order types this app will actually send. Others stay visible and locked. */
export const SENDABLE_ORDER_TYPES = ["limit"] as const;
export const DISPLAY_ORDER_TYPES = ["limit", "market", "stop_limit"] as const;

export interface LiveTradingSections {
  readonly maxAllocatedCapitalUsd: number | null;
  readonly perTradeAmountUsd: number | null;
  readonly reserveBalanceUsd: number | null;
  readonly maxTotalExposureUsd: number | null;
  readonly approvedInstruments: readonly string[];
  readonly sizingMethod: SizingMethod;
  readonly fixedAssetQuantity: number | null;
  readonly percentOfCapital: number | null;
  readonly maxDailyTrades: number | null;
  readonly maxSlippagePct: number | null;
  readonly orderDuration: OrderDuration;
  readonly orderTypes: readonly string[];
  readonly strategyActions: readonly string[];
  readonly accountStopFloorPct: number | null;
  readonly maxConsecutiveLosses: number | null;
  readonly pauseOnMaxDailyLoss: boolean;
  readonly pauseOnPeakDrawdown: boolean;
  readonly pauseOnConsecutiveLosses: boolean;
  readonly executionMode: "manual" | "autonomous";
  readonly permOpenPositions: boolean;
  readonly permClosePositions: boolean;
  readonly permModifyOrders: boolean;
  readonly permManageProtective: boolean;
  readonly permExecuteStrategies: boolean;
  readonly withdrawalsLocked: true;
  readonly environmentChoice: "paper" | "live";
  readonly providerChoice: LiveProviderChoice;
  readonly peakEquityUsd: number | null;
  readonly consecutiveLosses: number;
  readonly permissionsConfirmed: boolean;
}

export interface LiveSectionsFacts extends LiveTradingSections {
  readonly tradesToday: number;
  readonly quotedSlippagePct: number | null;
  readonly brokerApprovalKnown: boolean;
}

export const DEFAULT_LIVE_SECTIONS: LiveTradingSections = {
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
  orderTypes: ["limit"],
  strategyActions: [...FULL_STRATEGY_ACTIONS],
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

const optionalPositive = z.number().finite().positive().nullable();

export const liveSectionsInputSchema = z.object({
  maxAllocatedCapitalUsd: optionalPositive,
  perTradeAmountUsd: optionalPositive,
  reserveBalanceUsd: z.number().finite().min(0).nullable(),
  maxTotalExposureUsd: optionalPositive,
  approvedInstruments: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9.\-]{1,15}$/)).max(40),
  sizingMethod: z.enum(SIZING_METHODS),
  fixedAssetQuantity: optionalPositive,
  percentOfCapital: z.number().finite().positive().max(100).nullable(),
  maxDailyTrades: z.number().int().positive().max(500).nullable(),
  maxSlippagePct: z.number().finite().min(0).max(20).nullable(),
  orderDuration: z.enum(ORDER_DURATIONS),
  orderTypes: z.array(z.enum(DISPLAY_ORDER_TYPES)).min(1).max(3),
  strategyActions: z.array(z.enum(FULL_STRATEGY_ACTIONS)).min(1),
  accountStopFloorPct: z.number().finite().positive().max(100).nullable(),
  maxConsecutiveLosses: z.number().int().positive().max(100).nullable(),
  pauseOnMaxDailyLoss: z.literal(true),
  pauseOnPeakDrawdown: z.literal(true),
  pauseOnConsecutiveLosses: z.literal(true),
  executionMode: z.enum(["manual", "autonomous"]),
  permOpenPositions: z.boolean(),
  permClosePositions: z.boolean(),
  permModifyOrders: z.boolean(),
  permManageProtective: z.boolean(),
  permExecuteStrategies: z.boolean(),
  withdrawalsLocked: z.literal(true),
  environmentChoice: z.enum(["paper", "live"]),
  providerChoice: z.enum(LIVE_PROVIDER_CHOICES),
  permissionsConfirmed: z.boolean(),
  maxLossPerTradeUsd: optionalPositive,
  maxDailyLossUsd: optionalPositive,
  maxDrawdownPct: z.number().finite().positive().max(100),
  maxConcurrentPositions: z.number().int().positive().max(100).nullable(),
});

export type LiveSectionsInput = z.infer<typeof liveSectionsInputSchema>;

/** Robinhood Agentic and Kraken can be chosen. Kalshi stays locked. */
export function providerControlState(id: string): { readonly locked: boolean; readonly clickable: boolean; readonly reason: string } {
  const key = id.toLowerCase();
  if (key === "kraken") {
    return { locked: false, clickable: true, reason: "Kraken trades through your saved API key." };
  }
  if (key === "kalshi") {
    return { locked: true, clickable: false, reason: "Kalshi is locked in this configuration and cannot be selected." };
  }
  if (key === "robinhood" || key === "robinhood_mcp") {
    return { locked: false, clickable: true, reason: "Robinhood Agentic is the live provider." };
  }
  return { locked: true, clickable: false, reason: "This provider is not available in this configuration." };
}

export function orderTypeSupported(type: string): boolean {
  return (SENDABLE_ORDER_TYPES as readonly string[]).includes(type);
}

export function isBuyOnlyStrategy(actions: readonly string[]): boolean {
  const normalized = actions.map((action) => action.toLowerCase());
  return normalized.length === 0 || normalized.every((action) => action === "buy");
}

export function instrumentAllowed(symbol: string, list: readonly string[]): boolean {
  if (list.length === 0) return false;
  const upper = symbol.toUpperCase();
  const base = upper.replace(/[-/].*$/, "");
  return list.some((item) => {
    const candidate = item.toUpperCase();
    return candidate === upper || candidate === base || candidate.replace(/[-/].*$/, "") === base;
  });
}

export function peakToTroughDrawdownPct(peakEquityUsd: number | null, equityUsd: number | null): number | null {
  if (peakEquityUsd === null || equityUsd === null || peakEquityUsd <= 0) return null;
  const drawdown = ((peakEquityUsd - equityUsd) / peakEquityUsd) * 100;
  if (!Number.isFinite(drawdown)) return null;
  return Math.round(Math.max(0, drawdown) * 100) / 100;
}

/** Account caps win. A strategy number may be tighter, never looser. */
export function strategyLoosenProblems(
  account: {
    readonly perTradeAmountUsd: number | null;
    readonly maxPositionSizeUsd: number | null;
    readonly maxDailyExposureUsd: number | null;
    readonly accountStopFloorPct: number | null;
  },
  strategy: {
    readonly maxStakeUsd: number | null;
    readonly dailyCapUsd: number | null;
    readonly stopLossPct: number | null;
    readonly trailingStopPct: number | null;
  },
): readonly string[] {
  const problems: string[] = [];
  const stakeCeiling = account.perTradeAmountUsd ?? account.maxPositionSizeUsd;
  if (stakeCeiling !== null && strategy.maxStakeUsd !== null && strategy.maxStakeUsd > stakeCeiling + 1e-9) {
    problems.push(`Strategy stake $${strategy.maxStakeUsd.toFixed(2)} is looser than the account cap $${stakeCeiling.toFixed(2)}.`);
  }
  if (account.maxDailyExposureUsd !== null && strategy.dailyCapUsd !== null && strategy.dailyCapUsd > account.maxDailyExposureUsd + 1e-9) {
    problems.push(`Strategy daily cap $${strategy.dailyCapUsd.toFixed(2)} is looser than account exposure $${account.maxDailyExposureUsd.toFixed(2)}.`);
  }
  if (account.accountStopFloorPct !== null && strategy.stopLossPct !== null && strategy.stopLossPct > account.accountStopFloorPct + 1e-9) {
    problems.push(`Strategy stop-loss ${strategy.stopLossPct}% is looser than the account floor ${account.accountStopFloorPct}%.`);
  }
  if (account.accountStopFloorPct !== null && strategy.trailingStopPct !== null && strategy.trailingStopPct > account.accountStopFloorPct + 1e-9) {
    problems.push(`Strategy trailing stop ${strategy.trailingStopPct}% is looser than the account floor ${account.accountStopFloorPct}%.`);
  }
  return problems;
}

export function validateLiveSections(
  input: LiveTradingSections,
  knownEquityUsd: number | null,
): readonly string[] {
  const errors: string[] = [];
  if (isBuyOnlyStrategy(input.strategyActions)) {
    errors.push("Strategy actions cannot be buy-only. Include sell, stop-loss, and take-profit.");
  }
  if (!input.orderTypes.some(orderTypeSupported)) {
    errors.push("Choose a supported order type. Limit is the type this connection can send.");
  }
  if (input.sizingMethod === "fixed_dollar" && input.perTradeAmountUsd === null) {
    errors.push("Per Trade Amount in USD is required for fixed-dollar sizing.");
  }
  if (input.sizingMethod === "fixed_quantity" && input.fixedAssetQuantity === null) {
    errors.push("Fixed asset quantity is required for that sizing method.");
  }
  if (input.sizingMethod === "percent_capital" && input.percentOfCapital === null) {
    errors.push("Percent of allocated capital is required for that sizing method.");
  }
  if (
    input.perTradeAmountUsd !== null &&
    input.maxAllocatedCapitalUsd !== null &&
    input.perTradeAmountUsd > input.maxAllocatedCapitalUsd
  ) {
    errors.push("Per Trade Amount cannot exceed max allocated capital.");
  }
  if (
    input.perTradeAmountUsd !== null &&
    input.maxTotalExposureUsd !== null &&
    input.perTradeAmountUsd > input.maxTotalExposureUsd
  ) {
    errors.push("Per Trade Amount cannot exceed max total capital exposure.");
  }
  if (
    input.maxAllocatedCapitalUsd !== null &&
    input.maxTotalExposureUsd !== null &&
    input.maxAllocatedCapitalUsd > input.maxTotalExposureUsd
  ) {
    errors.push("Max allocated capital cannot exceed max total capital exposure.");
  }
  if (
    input.reserveBalanceUsd !== null &&
    knownEquityUsd !== null &&
    knownEquityUsd > 0 &&
    input.reserveBalanceUsd > knownEquityUsd
  ) {
    errors.push("Reserve balance cannot exceed the reported account equity.");
  }
  if (input.withdrawalsLocked !== true) errors.push("Withdrawals, external transfers, and funding stay locked.");
  if (!(LIVE_PROVIDER_CHOICES as readonly string[]).includes(input.providerChoice)) {
    errors.push("Choose Robinhood Agentic or Kraken as the provider.");
  }
  return errors;
}

export interface SectionFailures {
  readonly provider: string | null;
  readonly capital: string | null;
  readonly position: string | null;
  readonly exposure: string | null;
  readonly loss: string | null;
  readonly authority: string | null;
  readonly strategy: string | null;
  readonly preflight: string | null;
}

const NO_SECTION_FAILURES: SectionFailures = {
  provider: null,
  capital: null,
  position: null,
  exposure: null,
  loss: null,
  authority: null,
  strategy: null,
  preflight: null,
};

export function liveSectionFailures(args: {
  readonly environment: "paper" | "live";
  readonly provider: string;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly stakeUsd: number;
  readonly freeCashUsd: number | null;
  readonly sections: LiveSectionsFacts | null | undefined;
}): SectionFailures {
  if (!args.sections || args.environment !== "live") return NO_SECTION_FAILURES;
  const sections = args.sections;
  const out: Record<keyof SectionFailures, string | null> = { ...NO_SECTION_FAILURES };
  const keep = (key: keyof SectionFailures, message: string) => {
    if (!out[key]) out[key] = message;
  };

  const chosenVenue = providerVenue(sections.providerChoice);
  if ((args.provider === "kraken" || args.provider === "robinhood") && args.provider !== chosenVenue) {
    const other = args.provider === "kraken" ? "Kraken" : "Robinhood";
    keep("provider", `${other} is locked: it is not the selected live provider (${providerLabel(sections.providerChoice)} is). No order was sent.`);
  }
  if (args.provider === "kalshi") {
    keep("provider", "Kalshi is locked in this configuration and is not a live venue. No order was sent.");
  }
  if (isBuyOnlyStrategy(sections.strategyActions)) {
    keep("strategy", "Live strategy actions cannot be buy-only. Sell, stop-loss, and take-profit stay available.");
  }
  if (sections.sizingMethod === "fixed_dollar" && (sections.perTradeAmountUsd === null || sections.perTradeAmountUsd <= 0)) {
    keep("position", "Per Trade Amount in USD is not set.");
  }
  if (sections.perTradeAmountUsd !== null && args.stakeUsd > sections.perTradeAmountUsd + 1e-9) {
    keep("position", `Stake exceeds Per Trade Amount in USD ($${sections.perTradeAmountUsd.toFixed(2)}).`);
  }
  if (sections.maxDailyTrades !== null && sections.tradesToday >= sections.maxDailyTrades) {
    keep("position", `Daily trade cap reached (${sections.tradesToday} of ${sections.maxDailyTrades}).`);
  }
  if (!instrumentAllowed(args.symbol, sections.approvedInstruments)) {
    keep("exposure", `${args.symbol} is not on the approved instrument list.`);
  }
  if (sections.maxTotalExposureUsd !== null && args.stakeUsd > sections.maxTotalExposureUsd) {
    keep("exposure", `Stake exceeds max total capital exposure ($${sections.maxTotalExposureUsd.toFixed(2)}).`);
  }
  if (args.freeCashUsd !== null && args.freeCashUsd + 1e-9 < args.stakeUsd) {
    keep("capital", `Buying power $${args.freeCashUsd.toFixed(2)} is below the stake $${args.stakeUsd.toFixed(2)}.`);
  }
  if (
    sections.reserveBalanceUsd !== null &&
    args.freeCashUsd !== null &&
    args.freeCashUsd - args.stakeUsd < sections.reserveBalanceUsd - 1e-9
  ) {
    keep("capital", `This order would spend the reserve balance ($${sections.reserveBalanceUsd.toFixed(2)} must stay untraded).`);
  }
  if (
    sections.pauseOnConsecutiveLosses &&
    sections.maxConsecutiveLosses !== null &&
    sections.consecutiveLosses >= sections.maxConsecutiveLosses
  ) {
    keep("loss", `Consecutive-loss lockout: ${sections.consecutiveLosses} losing trades reached the limit of ${sections.maxConsecutiveLosses}.`);
  }
  if (sections.maxSlippagePct !== null && sections.quotedSlippagePct === null) {
    keep("preflight", "Slippage was not measured, so the order fails closed.");
  } else if (
    sections.maxSlippagePct !== null &&
    sections.quotedSlippagePct !== null &&
    sections.quotedSlippagePct > sections.maxSlippagePct
  ) {
    keep("preflight", `Slippage ${sections.quotedSlippagePct}% exceeds the maximum ${sections.maxSlippagePct}%.`);
  }
  const authority: string[] = [];
  if (!sections.withdrawalsLocked) authority.push("Withdrawals are permanently locked. The order was refused.");
  if (args.side === "buy" && (!sections.permOpenPositions || !sections.permExecuteStrategies)) {
    authority.push("Permission denied: opening a position is not granted.");
  }
  if (args.side === "sell" && (!sections.permClosePositions || !sections.permExecuteStrategies)) {
    authority.push("Permission denied: closing a position is not granted.");
  }
  if (sections.executionMode === "autonomous" && !sections.brokerApprovalKnown) {
    authority.push(
      sections.providerChoice === "kraken"
        ? "The Kraken key is not confirmed able to trade. Autonomous mode does not override the exchange."
        : "Robinhood Trade Approvals are not confirmed. Autonomous mode does not override the broker.",
    );
  }
  if (authority.length > 0) out.authority = authority.join(" ");
  return out;
}

export function equityBlockerCode(message: string): string {
  const detail = message.toLowerCase();
  if (detail.includes("paper")) return "ENVIRONMENT_BLOCKED";
  if (detail.includes("kill switch")) return "KILL_SWITCH";
  if (detail.includes("not connected") || detail.includes("unmatched")) return "PROVIDER_UNAVAILABLE";
  if (detail.includes("paused") || detail.includes("stopped")) return "TRADING_HALTED";
  return "APPLICATION_RISK_LIMIT";
}

export interface ChecklistItem {
  readonly id: string;
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface ActivationInput {
  readonly providerConnected: boolean;
  readonly accountSelected: boolean;
  readonly eligible: boolean;
  readonly eligibilityDetail: string;
  readonly environmentChoice: "paper" | "live";
  readonly liveRouteActive: boolean;
  readonly buyingPowerUsd: number | null;
  readonly sections: LiveTradingSections;
  readonly sectionErrors: readonly string[];
  readonly strategyArmed: boolean;
  readonly strategyPaperOnly: boolean;
  readonly strategyName: string | null;
  readonly postedTemps: number;
  readonly globalKillSwitch: boolean;
  readonly tradingState: "running" | "paused" | "stopped";
  readonly brokerApprovalKnown: boolean;
}

export function activationChecklist(input: ActivationInput): readonly ChecklistItem[] {
  const capitalReady =
    input.sectionErrors.length === 0 &&
    input.sections.maxAllocatedCapitalUsd !== null &&
    input.sections.perTradeAmountUsd !== null &&
    input.sections.reserveBalanceUsd !== null &&
    input.sections.maxTotalExposureUsd !== null;
  const instrumentsReady = input.sections.approvedInstruments.length > 0;
  const executionReady =
    !isBuyOnlyStrategy(input.sections.strategyActions) &&
    input.sections.orderTypes.some(orderTypeSupported) &&
    (input.sections.sizingMethod !== "fixed_dollar" || input.sections.perTradeAmountUsd !== null);
  const riskReady =
    input.sectionErrors.length === 0 &&
    input.sections.pauseOnMaxDailyLoss &&
    input.sections.pauseOnPeakDrawdown &&
    input.sections.pauseOnConsecutiveLosses;
  const agentReady =
    input.sections.permissionsConfirmed &&
    input.sections.withdrawalsLocked &&
    input.sections.permExecuteStrategies &&
    (input.sections.permOpenPositions || input.sections.permClosePositions) &&
    (input.sections.executionMode === "manual" || input.brokerApprovalKnown);
  const strategyReady = input.strategyArmed && !input.strategyPaperOnly && input.postedTemps > 0 && !isBuyOnlyStrategy(input.sections.strategyActions);
  const consecutiveLocked =
    input.sections.maxConsecutiveLosses !== null &&
    input.sections.consecutiveLosses >= input.sections.maxConsecutiveLosses;
  const safetyClear = !input.globalKillSwitch && input.tradingState !== "stopped" && !consecutiveLocked && input.sectionErrors.length === 0;

  const name = providerLabel(input.sections.providerChoice);
  const approvalGap =
    input.sections.providerChoice === "kraken"
      ? "The Kraken key is not confirmed able to trade."
      : "Autonomous mode does not override Robinhood Trade Approvals.";
  return [
    { id: "provider_auth", label: "Provider authenticated", ok: input.providerConnected, detail: input.providerConnected ? `${name} is connected.` : `Connect ${name} before live trading.` },
    { id: "account_selected", label: "Account selected", ok: input.accountSelected, detail: input.accountSelected ? `A ${name} account is selected.` : `No ${name} account is selected.` },
    { id: "eligibility", label: "Eligibility confirmed", ok: input.eligible, detail: input.eligibilityDetail },
    { id: "live_enabled", label: "Live trading selected", ok: input.environmentChoice === "live" && input.liveRouteActive, detail: input.environmentChoice === "live" ? "Live is selected. Activation is still required." : "Paper is selected. Choose Live to continue the checklist." },
    { id: "buying_power", label: "Buying power available", ok: input.buyingPowerUsd !== null && input.buyingPowerUsd > 0, detail: input.buyingPowerUsd === null ? "Buying power has not been reported." : `Buying power $${input.buyingPowerUsd.toFixed(2)}.` },
    { id: "capital_allocation", label: "Capital allocation saved", ok: capitalReady, detail: capitalReady ? "Per-trade amount, reserve, and total exposure are saved." : "Save max allocated capital, reserve, per-trade amount, and total exposure." },
    { id: "instruments", label: "Eligible instruments", ok: instrumentsReady, detail: instrumentsReady ? input.sections.approvedInstruments.join(", ") : "Add at least one approved instrument." },
    { id: "execution_prefs", label: "Execution preferences complete", ok: executionReady, detail: executionReady ? "Sizing, order type, and full strategy actions are set." : "Execution preferences are incomplete or buy-only." },
    { id: "risk_limits", label: "Risk limits valid", ok: riskReady, detail: riskReady ? "Account limits are saved and cannot be loosened by a strategy." : "Risk limits are missing or were loosened." },
    { id: "agent_auth", label: "Agent authorization established", ok: agentReady, detail: agentReady ? "Permissions were saved. Withdrawals stay locked." : input.sections.executionMode === "autonomous" && !input.brokerApprovalKnown ? approvalGap : "Save agent permissions. None are granted until you turn them on." },
    { id: "strategy_valid", label: "Strategy valid", ok: strategyReady, detail: strategyReady ? `${input.strategyName ?? "Strategy"} is armed and a TEMP is posted.` : "Arm a live strategy and post a TEMP before activation." },
    { id: "safety_clear", label: "No unresolved safety restrictions", ok: safetyClear, detail: safetyClear ? "No kill switch, stop, or consecutive-loss lock is in force." : "A kill switch, stop, lockout, or invalid limit is still in force." },
  ];
}

export function checklistPassed(items: readonly ChecklistItem[]): boolean {
  return items.length === 12 && items.every((item) => item.ok);
}

/** A fully configured manual Robinhood account, used by tests and dry runs. */
export function readyLiveGateFacts(overrides: Partial<LiveSectionsFacts> = {}): LiveSectionsFacts {
  return {
    ...DEFAULT_LIVE_SECTIONS,
    maxAllocatedCapitalUsd: 4000,
    perTradeAmountUsd: 1000,
    reserveBalanceUsd: 500,
    maxTotalExposureUsd: 5000,
    approvedInstruments: ["BTC", "ETH", "AAPL"],
    permissionsConfirmed: true,
    permOpenPositions: true,
    permClosePositions: true,
    permExecuteStrategies: true,
    environmentChoice: "live",
    maxConsecutiveLosses: 3,
    consecutiveLosses: 0,
    tradesToday: 0,
    quotedSlippagePct: null,
    brokerApprovalKnown: false,
    executionMode: "manual",
    ...overrides,
  };
}
