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
  "Autonomous authority is your signature given once, in advance, as a standing instruction. Orders will reach the venue with no person present. The app still holds no key: each order is signed by your own wallet under that standing instruction, and nothing here can withdraw, transfer, borrow or short.";

export const AUTO_COUNTERSIGN_TEXT =
  "Your agents may take a rank the moment the evidence is on the record, without you signing it off. This is not a loosening of the gate: every promotion requirement is unchanged and still graded against a record that has no financial field. An agent that has not earned the rank does not get it, signature or no signature.";
