import type { ParamSpec, ParamValue } from "@/domain/strategy-params";
import { PULLBACK_THEME } from "@/domain/pullback";
import { PRESETS, PRESET_THEME, type PresetId } from "@/domain/presets";
import { SHORT_THEME } from "@/domain/short";
import { TRADING_TYPE_LABEL, type TradingTypeId } from "@/domain/trading-types";

/**
 * The holder's start-to-trading path. Pure: it decides which line is done,
 * which button is next, and how a strategy is labelled. It does not place
 * orders or change a gate.
 *
 * Paper is the default. Live is a separate choice and always asks first.
 * Interns and non-holders stop at the first checklist line.
 */

export const CONNECT_HEADING = "Put your agents to work";
export const CONNECT_LINE = "Connect the wallet that holds your temp Agency NFTs.";
export const NOT_ELIGIBLE_LINE = "You need an Analyst or higher to trade";
export const HOLDINGS_UNKNOWN_LINE = "Holdings unknown. Retry the ownership read.";
export const AGENTS_HREF = "/hire";
export const WAITING_LINE = "Waiting for a setup";
export const SETUP_READY_LINE = "A setup can pass";
export const PAPER_BUTTON = "Start on paper";
export const LIVE_BUTTON = "Go live instead";
export const LIVE_BLOCKED_LINE = "Live needs a Floor Trader unlock or an owner override.";
export const EXIT_AGREEMENT = "I agree the bot exits automatically (stop and take profit)";
export const LIVE_TITLE = "Trade with real money?";

export const STATUS_CHIPS = ["Off", "Paper", "Live", "Paused"] as const;
export type StatusChip = (typeof STATUS_CHIPS)[number];

export type FlowScreen = "wallet" | "checklist" | "venue" | "strategy" | "settings" | "home";
export type ChecklistId = "wallet" | "venue" | "strategy" | "start";
export type TradingStateName = "running" | "paused" | "stopped";
export type HouseStrategyId = "pullback" | "reentry";
export type FlowVenueId = "kraken" | "robinhood" | "wallet" | "kraken_mcp" | "robinhood_mcp" | "kalshi";

export interface FlowFacts {
  readonly walletConnected: boolean;
  readonly held: number | null;
  readonly analystOrHigher: boolean;
  readonly liveUnlocked: boolean;
  readonly venueConnected: boolean;
  readonly strategyPicked: boolean;
  readonly started: boolean;
}

export interface ChecklistLine {
  readonly id: ChecklistId;
  readonly text: string;
  readonly done: boolean;
  readonly greyed: boolean;
}

export interface ChecklistModel {
  readonly title: string;
  readonly lines: readonly ChecklistLine[];
  readonly complete: boolean;
  readonly notEligible: boolean;
  readonly notice: string | null;
  readonly nextLabel: string | null;
  readonly nextScreen: FlowScreen | null;
}

export interface FlowStrategy {
  readonly id: HouseStrategyId;
  readonly name: string;
  readonly summary: string;
  readonly rules: string;
}

export interface FlowVenue {
  readonly id: FlowVenueId;
  readonly label: string;
  readonly detail: string;
  readonly selectable: boolean;
  readonly tone: "kraken" | "robinhood" | "neutral";
}

export const FLOW_STRATEGIES: readonly FlowStrategy[] = [
  {
    id: "pullback",
    name: "Perfect Pullback",
    summary: "Buys a 9 EMA pullback in an uptrend.",
    rules: PULLBACK_THEME,
  },
  {
    id: "reentry",
    name: "Re-entry",
    summary: "Buys back after a dip and recovery.",
    rules: PRESET_THEME,
  },
];

/** Kraken and Robinhood can be connected. Kalshi and both MCP paths stay visible and locked. */
export const FLOW_VENUES: readonly FlowVenue[] = [
  { id: "kraken", label: "Kraken", detail: "Crypto Spot", selectable: true, tone: "kraken" },
  { id: "robinhood", label: "Robinhood", detail: "Crypto Spot", selectable: true, tone: "robinhood" },
  { id: "wallet", label: "User Wallet", detail: "Fully manual", selectable: true, tone: "neutral" },
  { id: "kraken_mcp", label: "Official Kraken MCP", detail: "coming later", selectable: false, tone: "neutral" },
  { id: "robinhood_mcp", label: "Official Robinhood MCP", detail: "coming later", selectable: false, tone: "neutral" },
  { id: "kalshi", label: "Kalshi", detail: "coming later", selectable: false, tone: "neutral" },
];

const FRONT_KEYS = new Set(["max_stake_usd", "stop_loss_pct", "take_profit_pct"]);

export function flowStrategy(id: HouseStrategyId): FlowStrategy {
  return FLOW_STRATEGIES.find((s) => s.id === id) ?? FLOW_STRATEGIES[0]!;
}

export function useLabel(id: HouseStrategyId): string {
  return `Use ${flowStrategy(id).name}`;
}

export const BUILTIN_ORDER = ["reentry", "pullback", "short", "hedge", "hedge_flow", "kalshi_edge"] as const;
export type BuiltInStrategyId = (typeof BUILTIN_ORDER)[number];

export interface StrategyChoice {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly how: string;
  readonly paperOnly: boolean;
  readonly unavailable: boolean;
  readonly tag: string;
}

const BUILTIN_COPY: Record<BuiltInStrategyId, { name: string; summary: string; how: string; paperOnly: boolean }> = {
  reentry: {
    name: "Re-entry",
    summary: "Buys back after a dip and recovery.",
    how: PRESET_THEME,
    paperOnly: false,
  },
  pullback: {
    name: "Perfect Pullback",
    summary: "Buys a 9 EMA pullback in an uptrend.",
    how: PULLBACK_THEME,
    paperOnly: false,
  },
  short: {
    name: "Short",
    summary: "Paper only, no Go live option.",
    how: SHORT_THEME,
    paperOnly: true,
  },
  hedge: {
    name: "The Hedge Point",
    summary: "Reversals and breakouts confirmed by order flow.",
    how: "Reversals at estimated dealer-gamma levels, confirmed by measured aggressor order flow. Kraken spot is long only.",
    paperOnly: false,
  },
  hedge_flow: {
    name: "The Hedge Point · Order Flow Only",
    summary: "The same entries without dealer positioning.",
    how: "Reversal and breakout-retest entries from prior highs and lows, confirmed by order flow. It does not fall back to the full Hedge Point.",
    paperOnly: false,
  },
  kalshi_edge: {
    name: "Kalshi Event Edge",
    summary: "",
    how: "",
    paperOnly: false,
  },
};

/** Kalshi Event Edge never opens. Other built-ins open only on a venue that trades them, for an eligible holder. */
export function builtinAvailable(id: BuiltInStrategyId, venue: string, eligible: boolean): boolean {
  if (id === "kalshi_edge" || !eligible) return false;
  if (venue === "kraken") return true;
  if (venue === "robinhood") return id === "reentry";
  return false;
}

export function builtinChoices(venue: string, eligible: boolean): StrategyChoice[] {
  return BUILTIN_ORDER.map((id) => {
    const copy = BUILTIN_COPY[id];
    const unavailable = !builtinAvailable(id, venue, eligible);
    return {
      id,
      name: copy.name,
      summary: unavailable && id === "kalshi_edge" ? "" : copy.summary,
      how: unavailable && id === "kalshi_edge" ? "" : copy.how,
      paperOnly: copy.paperOnly,
      unavailable,
      tag: copy.paperOnly && !unavailable ? "PAPER ONLY" : "",
    };
  });
}

export function isPaperOnlyChoice(id: string): boolean {
  return id === "short";
}

export function presetChoices(venue: string, eligible: boolean): StrategyChoice[] {
  const open = builtinAvailable("reentry", venue, eligible);
  return (Object.keys(PRESETS) as PresetId[]).map((id) => {
    const preset = PRESETS[id];
    return {
      id: `preset:${id}`,
      name: preset.name,
      summary: preset.summary,
      how: preset.detail,
      paperOnly: false,
      unavailable: !open,
      tag: "",
    };
  });
}

export function choiceById(id: string, venue: string, eligible: boolean): StrategyChoice | null {
  return [...builtinChoices(venue, eligible), ...presetChoices(venue, eligible)].find((item) => item.id === id) ?? null;
}

/** Analyst or higher, with at least one TEMP. Interns and empty wallets are not eligible. */
export function holderEligible(facts: FlowFacts): boolean {
  return facts.walletConnected && facts.held !== null && facts.held >= 1 && facts.analystOrHigher;
}

export function levelDetail(facts: FlowFacts): string {
  if (!facts.walletConnected) return "";
  if (facts.held === null) return "Wallet connected";
  if (facts.held < 1) return "Wallet connected · no TEMP";
  const rank = facts.analystOrHigher ? "Analyst" : "Intern";
  return `Wallet connected · ${facts.held} ${rank}`;
}

export function setupChecklist(facts: FlowFacts): ChecklistModel {
  const eligible = holderEligible(facts);
  const notEligible = facts.walletConnected && !eligible;
  const notice = !facts.walletConnected
    ? null
    : facts.held === null
      ? HOLDINGS_UNKNOWN_LINE
      : notEligible
        ? NOT_ELIGIBLE_LINE
        : null;
  const walletDone = facts.walletConnected;
  const venueDone = eligible && facts.venueConnected;
  const strategyDone = venueDone && facts.strategyPicked;
  const startDone = strategyDone && facts.started;
  const grey = notEligible;
  const lines: ChecklistLine[] = [
    { id: "wallet", text: walletDone ? levelDetail(facts) : "Wallet connected", done: walletDone, greyed: false },
    { id: "venue", text: "Connect a venue", done: venueDone, greyed: grey || !walletDone },
    { id: "strategy", text: "Pick a strategy", done: strategyDone, greyed: grey || !venueDone },
    { id: "start", text: "Start on paper or go live", done: startDone, greyed: grey || !strategyDone },
  ];
  const complete = lines.every((line) => line.done);
  const next = nextStep(facts);
  return {
    title: "Get trading in 3 steps",
    lines,
    complete,
    notEligible,
    notice,
    nextLabel: complete || notEligible ? null : next.label,
    nextScreen: complete || notEligible ? null : next.screen,
  };
}

export function nextStep(facts: FlowFacts): { label: string; screen: FlowScreen } {
  if (!facts.walletConnected) return { label: "Connect wallet", screen: "wallet" };
  if (!facts.venueConnected) return { label: "Continue: connect a venue", screen: "venue" };
  if (!facts.strategyPicked) return { label: "Continue: pick a strategy", screen: "strategy" };
  return { label: "Continue: start on paper", screen: "settings" };
}

/**
 * One chip. Off is not running. Paper is the armed paper strategy.
 * Live is armed with live funds on. Paused covers the holder's pause and stop.
 */
export function statusChip(input: {
  armed: boolean;
  paperOnly: boolean;
  liveEnabled: boolean;
  tradingState: TradingStateName;
}): StatusChip {
  if (!input.armed) return "Off";
  if (input.tradingState === "paused" || input.tradingState === "stopped") return "Paused";
  if (input.liveEnabled && !input.paperOnly) return "Live";
  return "Paper";
}

export function rowButton(chip: StatusChip): "Start" | "Stop" | "Resume" {
  if (chip === "Paused") return "Resume";
  if (chip === "Off") return "Start";
  return "Stop";
}

/** Plain status line. The old "Gate: none pass" line is "Waiting for a setup". */
export function statusLine(gatePasses: boolean | null): string {
  return gatePasses === true ? SETUP_READY_LINE : WAITING_LINE;
}

export function rowSummary(stake: number | null, venue: string, type: string): string {
  const money = stake === null || !Number.isFinite(stake) ? "Per trade amount not set" : `$${stake}`;
  return `${money} · ${venue} · ${type}`;
}

export interface SettingsSplit {
  readonly front: readonly ParamSpec[];
  readonly advanced: readonly ParamSpec[];
  readonly advancedLabel: string;
}

/** Stake, stop and take profit stay up front. Every other setting is Advanced. */
export function splitKeySettings(specs: readonly ParamSpec[]): SettingsSplit {
  const front = specs.filter((spec) => FRONT_KEYS.has(spec.key));
  const advanced = specs.filter((spec) => !FRONT_KEYS.has(spec.key));
  return {
    front,
    advanced,
    advancedLabel: `Advanced (${advanced.length} settings, defaults filled in)`,
  };
}

export type DraftValue = string | boolean | string[];

export function settingsDraft(specs: readonly ParamSpec[], values?: Record<string, ParamValue>): Record<string, DraftValue> {
  const draft: Record<string, DraftValue> = {};
  for (const spec of specs) {
    const value = values?.[spec.key] ?? spec.defaultValue;
    if (spec.kind === "toggle") draft[spec.key] = value === true;
    else if (spec.kind === "multi") draft[spec.key] = Array.isArray(value) ? [...(value as string[])] : [];
    else draft[spec.key] = value === null || value === undefined ? "" : String(value);
  }
  return draft;
}

export type StartChoice =
  | { readonly kind: "paper"; readonly steps: readonly ["save", "paper"]; readonly confirm: false }
  | { readonly kind: "live"; readonly confirm: true }
  | { readonly kind: "blocked"; readonly reason: string };

/**
 * Start on paper saves and starts paper together, with no confirm dialog.
 * Go live always confirms, and only when a Floor Trader unlock or an owner override is on.
 */
export function startChoice(choice: "paper" | "live", liveUnlocked: boolean): StartChoice {
  if (choice === "paper") return { kind: "paper", steps: ["save", "paper"], confirm: false };
  if (!liveUnlocked) return { kind: "blocked", reason: LIVE_BLOCKED_LINE };
  return { kind: "live", confirm: true };
}

export function liveSummary(venue: string, type: TradingTypeId | string, stake: number | null): string {
  const typeLabel = (TRADING_TYPE_LABEL as Record<string, string>)[type] ?? type;
  const money = stake === null || !Number.isFinite(stake) ? "stake not set" : `up to $${stake} a trade`;
  return `${venue} · ${typeLabel} · ${money}`;
}

export function connectLabel(venue: FlowVenueId): string {
  if (venue === "kraken") return "Connect Kraken";
  if (venue === "robinhood") return "Connect Robinhood";
  if (venue === "wallet") return "Use User Wallet";
  return "Coming later";
}

export function stepMark(screen: FlowScreen): string | null {
  if (screen === "venue") return "Step 2 of 4";
  if (screen === "strategy") return "Step 3 of 4";
  if (screen === "settings") return "Step 4 of 4";
  return null;
}
