/**
 * Employment events. Append-only. Never mutated, never deleted.
 *
 * Persisted ids `clock_in` / `clock_out` are frozen. User-facing copy says
 * "punch in" / "punch out".
 */

export type Rank =
  "intern" | "analyst" | "junior_trader" | "trader" | "senior_trader" | "floor_trader";

export const RANK_ORDER: readonly Rank[] = [
  "intern",
  "analyst",
  "junior_trader",
  "trader",
  "senior_trader",
  "floor_trader",
];

export const RANK_TITLE: Record<Rank, string> = {
  intern: "Intern",
  analyst: "Analyst",
  junior_trader: "Junior Trader",
  trader: "Trader",
  senior_trader: "Senior Trader",
  floor_trader: "Floor Trader",
};

export type Desk = "research" | "research_ii" | "copilot" | "floor" | "training";

export const DESK_TITLE: Record<Desk, string> = {
  research: "Research",
  research_ii: "Research Desk II",
  copilot: "Copilot",
  floor: "The Floor",
  training: "Training",
};

export type Skill = "pricing" | "risk" | "execution" | "research";

/** Every XP award carries its reason. There is no setXp anywhere. */
export interface XpAward {
  readonly amount: number;
  readonly reason: string;
  readonly skill: Skill;
}

interface EventBase {
  readonly id: string;
  /** Epoch milliseconds. No clock is read inside the kernel. */
  readonly at: number;
  readonly tempId: number;
}

export interface ClockInEvent extends EventBase {
  readonly type: "clock_in";
  readonly desk: Desk;
  readonly shiftId: string;
}

export interface ClockOutEvent extends EventBase {
  readonly type: "clock_out";
  readonly desk: Desk;
  readonly shiftId: string;
}

export interface WorkUnitEvent extends EventBase {
  readonly type: "work_unit";
  readonly desk: Desk;
  readonly summary: string;
  readonly xp: XpAward;
}

export type DecisionStance = "buy_yes" | "buy_no" | "stand_aside";

export interface DecisionEvent extends EventBase {
  readonly type: "decision";
  readonly desk: Desk;
  readonly market: string;
  readonly stance: DecisionStance;
  /** Venue price in cents (0-100). */
  readonly venueCents: number;
  /** The agent's own price in cents (0-100). */
  readonly modelCents: number;
  /** Signed edge in points. Positive means the model is above the venue. */
  readonly edgePoints: number;
  readonly edgeFloorPoints: number;
  readonly rationale: string;
  readonly xp: XpAward;
}

/**
 * An assignment a holder gave a TEMP. Carries no XP: XP is only ever awarded
 * on the sealed event, with a stated reason.
 */
export interface AssignmentGivenEvent extends EventBase {
  readonly type: "assignment_given";
  readonly assignmentId: string;
  readonly jobId: string;
  readonly desk: Desk;
  readonly title: string;
  readonly decisionsRequired: number;
  readonly mandateDrawdownBps: number;
  readonly mandateTurnoverTurns: number;
  /** What the job will pay once sealed, stated up front. */
  readonly xpOnSeal: number;
  readonly xpSkill: Skill;
}

export interface AssignmentSealedEvent extends EventBase {
  readonly type: "assignment_sealed";
  readonly assignmentId: string;
  readonly desk: Desk;
  readonly title: string;
  /** Decisions the assignment required, and how many were recorded. */
  readonly decisionsRequired: number;
  readonly decisionsRecorded: number;
  /** Worst peak drawdown observed, in basis points, and the mandate ceiling. */
  readonly peakDrawdownBps: number;
  readonly mandateDrawdownBps: number;
  /** Turnover actually used and the mandate ceiling, both in book turns. */
  readonly turnoverTurns: number;
  readonly mandateTurnoverTurns: number;
  readonly xp: XpAward;
}

export interface PromotionGrantedEvent extends EventBase {
  readonly type: "promotion_granted";
  readonly from: Rank;
  readonly to: Rank;
  /** Assignment ids that formed the sealed evidence. */
  readonly evidence: readonly string[];
}

/**
 * A promotion the TEMP earned through the unchanged promotion gate while the
 * holder's "Let earned ranks be taken" setting is off. It does not change rank:
 * rank changes only with a later promotion_granted, once the holder countersigns.
 */
export interface PromotionEarnedEvent extends EventBase {
  readonly type: "promotion_earned";
  readonly from: Rank;
  readonly to: Rank;
  readonly evidence: readonly string[];
}

/**
 * Money. Kept entirely separate from career. foldCareer must never match on
 * this variant.
 */
export interface FinancialResultEvent extends EventBase {
  readonly type: "financial_result";
  readonly positionId: string;
  readonly market: string;
  /** Null on spot: buying an asset outright has no outcome to pick. */
  readonly outcome: "yes" | "no" | null;
  readonly shares: number;
  /** Cents paid per share. */
  readonly costCents: number;
  /** Last usable venue mark in cents, or null when no price is usable. */
  readonly markCents: number | null;
  readonly settled: boolean;
  /**
   * "paper" fills are simulated at the real quote and never touched a venue.
   * Absent on older rows, which were all live.
   */
  readonly mode?: "paper" | "live";
  readonly venue?: "polymarket" | "kraken" | "robinhood";
  /** Fee actually charged on the fill, in cents. Never assumed to be zero. */
  readonly feeCents?: number;
}


/**
 * A Risk Supervisor verdict. Every adjudication is appended, refusals
 * included: a refusal is evidence of the supervisor working.
 */
export interface AdjudicationEvent extends EventBase {
  readonly type: "adjudication";
  readonly desk: Desk;
  readonly market: string;
  readonly intentKind: "buy" | "sell" | "spot_buy" | "stand_aside" | "malformed";
  readonly outcome: "approved" | "proposal_only" | "refused" | "stood_aside" | "malformed";
  /** Named reason. Present on every refusal. */
  readonly reason: string;
  readonly detail: string;
  readonly shares: number | null;
  readonly limitCents: number | null;
  /** Exact worst case, not an estimate: what the position costs. */
  readonly maxLossCents: number | null;
  readonly edgePoints: number | null;
  readonly edgeFloorPoints: number | null;
}

/**
 * The outcome of asking the holder's own wallet to sign one order. The app
 * holds no key and no credential; this records what the holder did.
 */
export interface SignatureEvent extends EventBase {
  readonly type: "signature";
  readonly proposalId: string;
  readonly market: string;
  readonly state: "signed" | "rejected";
  /** EIP-712 digest of the struct that was shown. */
  readonly digest: string;
  readonly demo: boolean;
  readonly note: string;
}

/**
 * A holder put this TEMP on their roster. Ownership is not verified on-chain
 * anywhere in this codebase: this records the holder's own action, nothing more.
 */
export interface HiredEvent extends EventBase {
  readonly type: "hired";
  readonly startingRank: Rank;
  readonly note: string;
}

/**
 * The holder put this TEMP on a desk, moved it to another one, or stood it
 * down. The record keeps every change; the current posting is folded from it.
 */
export interface AssignmentChangedEvent extends EventBase {
  readonly type: "assignment_changed";
  readonly assignmentId: string;
  readonly desk: Desk;
  readonly venue: string;
  readonly mode: "live";
  readonly active: boolean;
  readonly note: string;
}

/**
 * A note filed to the desk intel board. It carries NO XP: filing is not the
 * achievement. Anyone can file a note; only a used one moved a decision.
 */
/**
 * A scheduled or manual desk run that produced no proposal. A run that finds
 * nothing is a result and belongs on the record; it carries no XP.
 */
export interface DeskRunEvent extends EventBase {
  readonly type: "desk_run";
  readonly desk: Desk;
  readonly mode: "live";
  readonly proposed: number;
  readonly note: string;
  /** The saved Agency Settings in effect on this run, when they were read. */
  readonly plan?: {
    readonly role: string;
    readonly authority: "countersign" | "autonomous";
    readonly action: "trade" | "hold" | "needs_info" | "research" | "role_blocked";
  };
  /** Every rule check on this run, one line per market evaluated, pass/fail against its limit. */
  readonly checklist?: readonly string[];
}

export interface IntelPublishedEvent extends EventBase {
  readonly type: "intel_published";
  readonly noteId: string;
  readonly assignmentId: string;
  readonly subject: string;
  readonly question: string;
  readonly stance: "bullish" | "bearish" | "neutral";
  readonly confidence: number;
  readonly basis: "settlement_source" | "realised_vol" | "venue_depth" | "time_decay";
  readonly note: string;
}

/** A trader used the note. The author is paid once, here, for being useful. */
export interface IntelCitedEvent extends EventBase {
  readonly type: "intel_cited";
  readonly noteId: string;
  readonly citedBy: number;
  readonly question: string;
  readonly xp: XpAward;
}

/**
 * The proposal lifecycle. Every outcome of a desk run and of a holder's
 * decision lands here, refusals and suppressions included. Because the ledger
 * is insert-only, a wrong outcome is corrected by appending another event,
 * never by editing one.
 */
export type ProposalOutcome =
  | "proposed"
  | "approved"
  | "rejected"
  | "expired"
  | "stale_price"
  | "cap_refused"
  | "suppressed_duplicate"
  | "concentration_skipped"
  | "placing"
  | "placed"
  | "resting"
  | "filled"
  | "failed"
  | "cancelled"
  | "unknown";

export const PROPOSAL_OUTCOME_LABEL: Record<ProposalOutcome, string> = {
  proposed: "proposed",
  approved: "approved",
  rejected: "rejected",
  expired: "expired",
  stale_price: "price moved past tolerance",
  cap_refused: "refused by a cap",
  suppressed_duplicate: "suppressed as a duplicate",
  concentration_skipped: "skipped: the same bet is already taken in this bucket",
  placing: "sending to the venue",
  placed: "placed at the venue",
  resting: "resting at the venue, unfilled",
  filled: "filled at the venue",
  failed: "refused by the venue",
  cancelled: "cancelled at the venue",
  unknown: "outcome unknown: check Polymarket",
};

export interface ProposalLifecycleEvent extends EventBase {
  readonly type: ProposalOutcome;
  readonly proposalId: string | null;
  readonly market: string;
  readonly conditionId: string | null;
  /** Null on spot: buying an asset outright has no outcome to pick. */
  readonly outcome: "yes" | "no" | null;
  readonly limitCents: number;
  readonly shares: number;
  /** Exact, not an estimate: shares x limit is the whole risk. */
  readonly maxLossCents: number;
  readonly modelCents: number | null;
  readonly venueCents: number | null;
  readonly edgePoints: number | null;
  readonly edgeFloorPoints: number | null;
  readonly strategyId: string | null;
  readonly ruleIndex: number | null;
  readonly detail: string;
}

/**
 * A correction to an open position's exits (for example a take-profit that
 * did not carry over from its rule). Appended, never edited: the position row
 * changes, and this records what changed and why.
 */
export interface PositionUpdatedEvent extends EventBase {
  readonly type: "position_updated";
  readonly positionId: string;
  readonly pair: string;
  readonly mode: "paper" | "live";
  readonly changes: Readonly<Record<string, { readonly from: number | null; readonly to: number | null }>>;
  readonly detail: string;
}

/**
 * A change to a strategy's settings, written by the server save path. One
 * event per save, listing every field that changed on every rule.
 */
export interface StrategyUpdatedEvent extends EventBase {
  readonly type: "strategy_updated";
  readonly strategyId: string;
  readonly strategyName: string;
  readonly changes: Readonly<Record<string, { readonly from: readonly (number | string | null)[]; readonly to: readonly (number | string | null)[] }>>;
  readonly detail: string;
}

/**
 * The holder's trading switch changed (Running, Paused or Stopped), from the
 * trading bar or the floating Kill switch. Written by the server under the
 * holder's lowest hired TEMP: the switch is account-wide, the record is per TEMP.
 */
/**
 * Append-only career evidence that is not XP. A mark never awards XP and
 * never changes rank by itself. `risk_resolved` is the only way a freeze lifts.
 */
export interface GovernanceEvent extends EventBase {
  readonly type: "governance";
  readonly mark:
    | "violation"
    | "violation_resolved"
    | "risk_freeze"
    | "risk_resolved"
    | "mentorship"
    | "leadership"
    | "strategy_contribution"
    | "floor_qualification"
    | "team_contribution"
    | "research_quality"
    | "designation_specialist"
    | "designation_lead"
    | "designation_manager";
  readonly ref: string;
  readonly note: string;
}

export interface TradingStateEvent extends EventBase {
  readonly type: "trading_state";
  readonly state: "running" | "paused" | "stopped";
  readonly via: "kill_switch" | "trading_bar";
  readonly expired: number;
  readonly cancelled: number;
  readonly cancelFailures: readonly string[];
  readonly detail: string;
}

/** BUY for every long; SHORT (PAPER) for a paper short's proposal events. */
export function proposalVerb(e: { readonly market: string }): string {
  return / short \(PAPER/.test(e.market) ? "SHORT (PAPER)" : "BUY";
}

export type EmploymentEvent =
  | HiredEvent
  | AssignmentChangedEvent
  | ClockInEvent
  | ClockOutEvent
  | WorkUnitEvent
  | DecisionEvent
  | AssignmentGivenEvent
  | AssignmentSealedEvent
  | PromotionGrantedEvent
  | PromotionEarnedEvent
  | AdjudicationEvent
  | SignatureEvent
  | DeskRunEvent
  | IntelPublishedEvent
  | IntelCitedEvent
  | ProposalLifecycleEvent
  | FinancialResultEvent
  | PositionUpdatedEvent
  | StrategyUpdatedEvent
  | TradingStateEvent
  | GovernanceEvent;


/** A per-TEMP ledger. Append with appendEvent; never splice, never patch. */
export interface Ledger {
  readonly tempId: number;
  readonly events: readonly EmploymentEvent[];
}

export function appendEvent(ledger: Ledger, event: EmploymentEvent): Ledger {
  return { tempId: ledger.tempId, events: [...ledger.events, event] };
}
