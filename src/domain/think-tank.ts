/**
 * The Think Tank: the research setups and the recorded review of them.
 * The checks here are fixed rules. No language model is called, and nothing
 * here places an order or turns live trading on.
 *
 * A pass and an unresolved result both become a suggestion. Paper, Go live
 * and Reject apply to that suggestion immediately, inside the stored consent
 * and the safety gates. They do not change another strategy's live flag.
 */

export const THINK_TANK_NAME = "The Think Tank";
export const THINK_TANK_MAX_ATTEMPTS = 3;
export const THINK_TANK_LEVERAGE_MIN = 1;
export const THINK_TANK_LEVERAGE_MAX = 5;

export interface QcFacts {
  readonly correct: boolean;
  readonly complete: boolean;
  readonly useful: boolean;
  readonly profitableAfterCosts: boolean;
  readonly beatsCash: boolean;
  readonly beatsBuyAndHold: boolean;
  readonly walkForwardConsistent: boolean;
  readonly deflatedSharpe: number;
  readonly holdoutDrawdownPct: number;
}

export function qcNotes(f: QcFacts): string[] {
  const notes: string[] = [];
  if (!f.correct) notes.push("Not correct: the fact-check did not clear.");
  if (!f.complete)
    notes.push(
      "Not complete: need a holdout, at least two walk-forward folds, and enough holdout trades.",
    );
  if (!f.useful)
    notes.push("Not useful: it does not beat the shipped rule on most assets in the holdout.");
  if (!f.profitableAfterCosts) notes.push("Not profitable after fees and funding.");
  if (!f.beatsCash) notes.push("Does not beat cash in the holdout.");
  if (!f.beatsBuyAndHold) notes.push("Does not beat buy-and-hold in the holdout.");
  if (!f.walkForwardConsistent) notes.push("Walk-forward is not consistent.");
  if (!(f.deflatedSharpe >= 0.9)) notes.push("Deflated Sharpe is under 0.9.");
  if (!(f.holdoutDrawdownPct <= 35)) notes.push("Holdout drawdown is above 35%.");
  return notes;
}

export function qcPasses(f: QcFacts): boolean {
  return qcNotes(f).length === 0;
}

export interface QcLoopResult {
  readonly status: "passed" | "unresolved";
  readonly tries: number;
  readonly notes: readonly string[];
}

/** At most three tries. A pass stops the loop. Both outcomes are suggestions. */
export function runQcLoop(tries: readonly QcFacts[]): QcLoopResult {
  const used = tries.slice(0, THINK_TANK_MAX_ATTEMPTS);
  if (used.length === 0)
    return { status: "unresolved", tries: 0, notes: ["No research try was run."] };
  for (let i = 0; i < used.length; i++) {
    const notes = qcNotes(used[i]!);
    if (notes.length === 0) return { status: "passed", tries: i + 1, notes: [] };
    if (i === used.length - 1 || i === THINK_TANK_MAX_ATTEMPTS - 1) {
      return { status: "unresolved", tries: i + 1, notes };
    }
  }
  return { status: "unresolved", tries: used.length, notes: ["Unresolved."] };
}

export type SuggestionDecision = "paper" | "go_live" | "reject";
export type StoredConsent = "autonomous" | "manual" | "none";

export interface Suggestion {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly evidence: "weak" | "recorded";
  /** Risk per trade the suggestion asks for, as a percent of the sleeve. */
  readonly riskPct: number;
  /** Leverage ceiling for this instrument. Spot and options stay at 1. */
  readonly leverageCeiling: number;
  readonly autoLive: false;
}

/**
 * Recorded perps-funding-trend note. The study was not re-run in this
 * change. It did not clear a 0.9 deflated Sharpe. Under a 1% risk budget
 * the sleeve is a small part of the allocation. Paper only. It is not
 * promoted to live by itself.
 */
export const PERPS_FUNDING_SUGGESTION: Suggestion = {
  id: "perps-funding-trend:paper-1pct",
  title: "Perps funding trend",
  body: "Paper recommendation. Risk 1% of the perps sleeve per trade. The recorded study did not clear a 0.9 deflated Sharpe, so the evidence is weak. This suggestion does not turn on live trading and does not place an order.",
  evidence: "weak",
  riskPct: 1,
  leverageCeiling: 5,
  autoLive: false,
};

export interface DecisionInput {
  readonly decision: SuggestionDecision;
  readonly consent: StoredConsent;
  /** 1–5, or null when Go live has not been given a leverage. */
  readonly leverage: number | null;
  readonly leverageCeiling: number;
  readonly killSwitch: boolean;
  readonly locationBlocked: boolean;
}

export type DecisionOutcome =
  | {
      readonly applied: true;
      readonly removed: true;
      readonly mode: "paper" | "rejected";
      readonly detail: string;
    }
  | {
      readonly applied: true;
      readonly removed: true;
      readonly mode: "live_intent";
      readonly leverage: number;
      readonly detail: string;
    }
  | { readonly applied: false; readonly removed: false; readonly detail: string };

/**
 * Apply one decision. Go live without stored consent, with the kill switch
 * on, outside 1–5, above the instrument ceiling, or in a blocked location
 * does not apply and does not remove the suggestion. Paper and Reject do
 * not change an account that is already live.
 */
export function applySuggestionDecision(input: DecisionInput): DecisionOutcome {
  if (input.decision === "reject") {
    return {
      applied: true,
      removed: true,
      mode: "rejected",
      detail: "Rejected. Removed from the undecided list. Nothing was changed on the account.",
    };
  }
  if (input.decision === "paper") {
    return {
      applied: true,
      removed: true,
      mode: "paper",
      detail:
        "Paper. This suggestion stays simulated. An account that is already live is not switched to paper.",
    };
  }
  if (input.killSwitch) {
    return {
      applied: false,
      removed: false,
      detail: "Go live did not apply: the kill switch is on.",
    };
  }
  if (input.locationBlocked) {
    return {
      applied: false,
      removed: false,
      detail: "Go live did not apply: perpetual futures are not available for this location.",
    };
  }
  if (input.consent !== "autonomous") {
    return {
      applied: false,
      removed: false,
      detail:
        "Go live did not apply: this account has not stored an autonomous trading authorization. A key is not authorization.",
    };
  }
  if (
    input.leverage === null ||
    !Number.isFinite(input.leverage) ||
    input.leverage < THINK_TANK_LEVERAGE_MIN ||
    input.leverage > THINK_TANK_LEVERAGE_MAX
  ) {
    return {
      applied: false,
      removed: false,
      detail:
        "Go live did not apply: set leverage from 1 to 5. Values outside that range are refused.",
    };
  }
  const ceiling = Math.min(THINK_TANK_LEVERAGE_MAX, Math.max(1, input.leverageCeiling));
  if (input.leverage > ceiling) {
    return {
      applied: false,
      removed: false,
      detail: `Go live did not apply: this instrument is capped at ${ceiling}x.`,
    };
  }
  return {
    applied: true,
    removed: true,
    mode: "live_intent",
    leverage: input.leverage,
    detail: `Go live recorded at ${input.leverage}x. It does not place an order. The existing live gates still have to pass, including the kill switch and, for perps, isolated margin.`,
  };
}

export interface OpsState {
  readonly leverage: number;
  readonly stopped: boolean;
  readonly mode: "paper" | "live_intent" | "idle";
}

export function clampLeverage(requested: number, ceiling: number): number | null {
  if (!Number.isFinite(requested)) return null;
  const cap = Math.min(THINK_TANK_LEVERAGE_MAX, Math.max(1, ceiling));
  if (requested < THINK_TANK_LEVERAGE_MIN || requested > cap) return null;
  return requested;
}

/** Stop blocks new entries and leaves the previous mode for Resume. */
export function stopEntries(state: OpsState): OpsState {
  return { ...state, stopped: true };
}

export function resumeEntries(state: OpsState): OpsState {
  return { ...state, stopped: false };
}
