import type { Job } from "./jobs";
import { RANK_ORDER, type Desk, type Rank } from "./events";

/**
 * How the holder wants the agency run. This is holder configuration, not an
 * employment event: it is never written to the ledger.
 *
 * Pure. No I/O, no clock read: the caller passes the instant that stamps an
 * authority agreement.
 */

export type PlanMode = "solo" | "team";
export type AgentRole = "auto" | "research" | "research_ii" | "copilot" | "floor" | "training";
export type TradeAuthority = "countersign" | "autonomous";
export type InfoPolicy = "ask" | "auto";

export interface RosterPlan {
  readonly mode: PlanMode;
  readonly infoPolicy: InfoPolicy;
  /** Per tempId. Only consulted in team mode. */
  readonly roles: Record<number, AgentRole>;
  readonly autoCountersign: boolean;
  readonly tradeAuthority: TradeAuthority;
  readonly authorityAgreedAt: number | null;
}

export const DEFAULT_PLAN: RosterPlan = {
  mode: "solo",
  infoPolicy: "ask",
  roles: {},
  // The cautious one. A default is not a decision, and the other setting
  // moves money without a person present.
  autoCountersign: false,
  tradeAuthority: "countersign",
  authorityAgreedAt: null,
};

export const ROLE_TITLE: Record<AgentRole, string> = {
  auto: "Whatever it is qualified for",
  research: "Research desk",
  research_ii: "Research Desk II",
  copilot: "Copilot desk",
  floor: "The Floor",
  training: "Training",
};

export const ROLE_DESK: Record<Exclude<AgentRole, "auto">, Desk> = {
  research: "research",
  research_ii: "research_ii",
  copilot: "copilot",
  floor: "floor",
  training: "training",
};

export const PLAN_MODE_TEXT: Record<PlanMode, string> = {
  solo: "One agent does the lot, in order, because one agent holds one assignment. It trains up the ladder, reaches a trading desk, and from then on has a problem a team does not: the research that would tell it what to do is work only it can go and do, and doing it means not trading.",
  team: "Each agent is given a role and stays in it. The researchers cover the desk's open questions, the trader reads their notes, and nobody has to stop doing one job to do another. That is the whole reason to own more than one TEMP.",
};

export const INFO_POLICY_TEXT: Record<InfoPolicy, string> = {
  ask: "Stop and raise it. The holder decides whether the agent leaves the desk to go and find out.",
  auto: "Go and get it, but only once “the book is flat” (no open trades), then come back to trading.",
};

export const PLAN_SESSION_NOTICE =
  "These choices are saved to your account and stay until you change them. They are holder configuration, not employment events: nothing here is written to the record.";

export const ROLE_NOTICE =
  "A role is a filter over the job board, never a promise. Every job still passes through its own rank floor, so a role an agent has not reached yet simply produces nothing and it goes back to working the ladder. Nothing is skipped and no clearance is granted by choosing from a dropdown.";

/**
 * THE GUARD. A solo agent never leaves a live position open to go and do
 * research. It watches the trade, exits it, and only then goes looking.
 *
 * Returns true only when leaving the desk is allowed. Named, exported and
 * callable so it can be found and tested rather than buried in a branch.
 */
export function mayLeaveDeskForResearch(input: {
  readonly mode: PlanMode;
  readonly openPositions: number;
}): boolean {
  if (input.mode === "team") return true;
  return input.openPositions === 0;
}

export type IdleReason =
  | { readonly kind: "on_assignment" }
  | { readonly kind: "holding_position"; readonly openPositions: number }
  | { readonly kind: "awaiting_holder" }
  | { readonly kind: "no_job_at_rank"; readonly rank: Rank }
  | { readonly kind: "idle" };

export const IDLE_TEXT: Record<IdleReason["kind"], string> = {
  on_assignment: "on assignment",
  holding_position: "holding a live position: it watches the trade before it does anything else",
  awaiting_holder: "waiting on you: the info policy is set to ask",
  no_job_at_rank: "no job on the board is open at its rank",
  idle: "idle, with a job available",
};

function rankAtLeast(rank: Rank, floor: Rank): boolean {
  return RANK_ORDER.indexOf(rank) >= RANK_ORDER.indexOf(floor);
}

/**
 * The jobs a plan would put in front of one agent. Roles filter; the rank
 * floor on each job still decides. Nothing here grants a clearance.
 */
export function jobsForAgent(
  plan: RosterPlan,
  agent: { readonly tempId: number; readonly rank: Rank },
  jobs: readonly Job[],
): readonly Job[] {
  const role = plan.mode === "team" ? (plan.roles[agent.tempId] ?? "auto") : "auto";
  return jobs
    .filter((job) => rankAtLeast(agent.rank, job.rankFloor))
    .filter((job) => role === "auto" || job.desk === ROLE_DESK[role]);
}

export function idleReason(
  plan: RosterPlan,
  agent: {
    readonly tempId: number;
    readonly rank: Rank;
    readonly onAssignment: boolean;
    readonly openPositions: number;
  },
  jobs: readonly Job[],
): IdleReason {
  if (agent.onAssignment) return { kind: "on_assignment" };
  if (!mayLeaveDeskForResearch({ mode: plan.mode, openPositions: agent.openPositions })) {
    return { kind: "holding_position", openPositions: agent.openPositions };
  }
  if (plan.mode === "solo" && plan.infoPolicy === "ask") return { kind: "awaiting_holder" };
  if (jobsForAgent(plan, agent, jobs).length === 0) {
    return { kind: "no_job_at_rank", rank: agent.rank };
  }
  return { kind: "idle" };
}

/**
 * The only way to change trade authority. While authorityAgreedAt is null,
 * tradeAuthority cannot be autonomous: enforced here, so it holds whatever
 * the UI does.
 */
export function setTradeAuthority(
  plan: RosterPlan,
  next: TradeAuthority,
  agreement: { readonly confirmed: boolean; readonly atMs: number } | null,
): RosterPlan {
  if (next === "countersign") {
    return { ...plan, tradeAuthority: "countersign", authorityAgreedAt: null };
  }
  if (!agreement?.confirmed) return plan;
  return { ...plan, tradeAuthority: "autonomous", authorityAgreedAt: agreement.atMs };
}

export const AUTONOMOUS_CONFIRMATION =
  "Autonomous authority is your approval given once, in advance, as a standing instruction. It is the same switch as Automatic: orders reach the venue with no person present, placed by the server with the venue key you stored, inside your strategy caps and only with live trading on. Nothing here can withdraw, transfer, borrow or short.";

export const AUTO_COUNTERSIGN_TEXT =
  "Your agents may take a rank the moment the evidence is on the record, without you signing it off. This is not a loosening of the gate: every promotion requirement is unchanged and still graded against a record that has no financial field. An agent that has not earned the rank does not get it, signature or no signature.";

/* ------------------------------------------------- the plan at run time */

/** The role a TEMP works under on a run, and whether that role may trade. */
export interface EffectiveRole {
  readonly role: AgentRole;
  readonly trades: boolean;
  /** Why it may not trade, when it may not. */
  readonly reason: string | null;
}

/**
 * Solo: every assigned TEMP is a solo trader. Team: "auto", Research Desk II,
 * Copilot and The Floor may propose or place; research and training log their
 * work and never reach an order.
 */
const TRADING_ROLES: readonly AgentRole[] = ["auto", "research_ii", "copilot", "floor"];

export function effectiveRole(plan: RosterPlan, tempId: number): EffectiveRole {
  if (plan.mode === "solo") return { role: "auto", trades: true, reason: null };
  const role = plan.roles[tempId] ?? "auto";
  if (TRADING_ROLES.includes(role)) return { role, trades: true, reason: null };
  return {
    role,
    trades: false,
    reason: `team role ${ROLE_TITLE[role]}: this role logs its work and never places orders`,
  };
}

/** Automatic and autonomous are one switch: the stored Automatic flag wins. */
export function withAuthority(plan: RosterPlan, automatic: boolean): RosterPlan {
  return automatic
    ? { ...plan, tradeAuthority: "autonomous" }
    : { ...plan, tradeAuthority: "countersign", authorityAgreedAt: null };
}

export type InfoAction =
  /** Trade as normal. */
  | "trade"
  /** Needs information but holds a position: it stays and watches the trade. */
  | "hold"
  /** Needs information, policy Ask: stays, raises a notice to the holder. */
  | "needs_info"
  /** Needs information, policy Auto, book flat: leaves for research this run. */
  | "research";

/**
 * What a solo agent does when it needs information. It never leaves with an
 * open position or a resting order; with Ask it never leaves at all.
 */
export function soloInfoStep(input: {
  readonly plan: RosterPlan;
  readonly needsInfo: boolean;
  /** Open positions plus resting or placed orders. */
  readonly openPositions: number;
  /** The action recorded on this TEMP's previous run, if any. */
  readonly lastAction: InfoAction | null;
}): InfoAction {
  if (input.plan.mode === "team" || !input.needsInfo) return "trade";
  // Research lasts one run: it comes back to trading on the next.
  if (input.lastAction === "research") return "trade";
  if (!mayLeaveDeskForResearch({ mode: input.plan.mode, openPositions: input.openPositions })) {
    return "hold";
  }
  return input.plan.infoPolicy === "ask" ? "needs_info" : "research";
}

/** Research is noted at most this often; it never replaces pricing. */
export const RESEARCH_EVERY_MS = 6 * 60 * 60 * 1000;

/**
 * One desk run's plan. Research NEVER replaces pricing and trading: the armed
 * strategy is priced and evaluated on every run, whatever the info policy.
 * With policy Auto and a flat book, research runs alongside pricing, at most
 * once per RESEARCH_EVERY_MS. `evaluateStrategy` is always true, by type.
 */
export function deskRunStep(input: {
  readonly plan: RosterPlan;
  readonly needsInfo: boolean;
  readonly openPositions: number;
  /** When this TEMP last researched, epoch ms; null = never. */
  readonly lastResearchAt: number | null;
  readonly now: number;
}): { readonly action: InfoAction; readonly evaluateStrategy: true } {
  const step = soloInfoStep({ plan: input.plan, needsInfo: input.needsInfo, openPositions: input.openPositions, lastAction: null });
  if (step === "research" && input.lastResearchAt !== null && input.now - input.lastResearchAt < RESEARCH_EVERY_MS) {
    return { action: "trade", evaluateStrategy: true };
  }
  return { action: step, evaluateStrategy: true };
}

export const INFO_ACTION_TEXT: Record<InfoAction, string> = {
  trade: "trading",
  hold: "needs information but holds a position, so it stays and watches the trade",
  needs_info: "needs information: waiting on you (your info policy is Ask), still at the desk and still pricing",
  research: "book is flat: researched alongside pricing this run (your info policy is Auto); the armed strategy was still priced and evaluated",
};
