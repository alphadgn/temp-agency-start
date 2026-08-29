import type { DecisionEvent, EmploymentEvent } from "./events";

/**
 * A Copilot proposal. Building one is the whole of what Copilot can do: it
 * waits for the holder's signature. Nothing here can fill, and nothing here
 * holds a key or a credential.
 */
export interface OrderProposal {
  readonly proposalId: string;
  readonly tempId: number;
  readonly at: number;
  readonly market: string;
  readonly outcome: "yes" | "no";
  readonly side: "buy";
  /** Limit price in cents. A share pays 100c. */
  readonly limitCents: number;
  readonly shares: number;
  /** Worst case is exactly what it costs: shares x limit. No leverage. */
  readonly maxLossCents: number;
  readonly modelCents: number;
  readonly venueCents: number;
  readonly edgePoints: number;
  readonly rationale: string;
  readonly state: "awaiting_signature";
}

function isDecision(event: EmploymentEvent): event is DecisionEvent {
  return event.type === "decision";
}

/**
 * Build the proposals a Copilot TEMP is waiting on: its actionable decisions
 * at the Copilot desk, newest first. Pure — the caller passes the events.
 */
export function copilotProposals(
  tempId: number,
  events: readonly EmploymentEvent[],
  limit = 4,
): readonly OrderProposal[] {
  return events
    .filter(isDecision)
    .filter(
      (e) => e.tempId === tempId && e.desk === "copilot" && e.stance !== "stand_aside",
    )
    .sort((a, b) => b.at - a.at)
    .slice(0, limit)
    .map((e) => {
      const outcome = e.stance === "buy_yes" ? "yes" : "no";
      const limitCents = outcome === "yes" ? e.venueCents : 100 - e.venueCents;
      const shares = 50 + (Math.abs(Math.round(e.edgePoints)) % 5) * 25;
      return {
        proposalId: `PR-${e.id}`,
        tempId,
        at: e.at,
        market: e.market,
        outcome,
        side: "buy" as const,
        limitCents,
        shares,
        maxLossCents: shares * limitCents,
        modelCents: e.modelCents,
        venueCents: e.venueCents,
        edgePoints: e.edgePoints,
        rationale: e.rationale,
        state: "awaiting_signature" as const,
      };
    });
}
