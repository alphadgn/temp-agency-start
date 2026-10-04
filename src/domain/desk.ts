import { foldCareer } from "./career";
import { foldFinancial } from "./financial";
import type { AdjudicationEvent, EmploymentEvent } from "./events";
import { BASE_EDGE_FLOOR_POINTS, calibrateEdgeFloor, type Assessment, type ClosedPosition, type EdgeFloor } from "./pricing";
import { effectiveEdgeFloor, spotEdgeFloorPoints, type EffectiveFloor, type StrategyRule } from "./strategy";
import { holdingKey, type Intent, type SupervisorContext, type Verdict } from "./supervisor";

/**
 * The desk plumbing that turns a record plus an assessment into something the
 * Risk Supervisor can adjudicate. Pure: no I/O, no clock read. The assessments
 * themselves come from the live board, never from a fixture.
 */

const DAY = 86_400_000;

/** Closed positions for calibration. Rows with no usable price are excluded. */
export function closedPositions(
  tempId: number,
  events: readonly EmploymentEvent[],
): readonly ClosedPosition[] {
  return foldFinancial(tempId, events)
    .positions.filter((p) => p.settled && p.markCents !== null)
    .map((p) => ({
      costUsd: (p.shares * p.costCents) / 100,
      proceedsUsd: (p.shares * (p.markCents ?? 0)) / 100,
    }));
}

/** The agent's own floor, calibrated from its own closed book. */
export function edgeFloorFor(
  tempId: number,
  events: readonly EmploymentEvent[],
): EdgeFloor {
  return calibrateEdgeFloor(closedPositions(tempId, events));
}

/**
 * The floor a spot decision works to. The strategy's spot floor is the base;
 * calibration scales it by the same ratio the TEMP's own closed book moved the
 * prediction-market floor away from its 6pt base. The prediction-market floor
 * itself is never applied to spot: a spot edge is a percent of notional, a
 * different unit, and 6pt there would refuse almost every trade.
 */
export function spotFloorFor(
  rule: Pick<StrategyRule, "edge_floor_points" | "spot_edge_floor_points">,
  calibratedPmPoints: number,
): EffectiveFloor {
  const base = spotEdgeFloorPoints(rule);
  const scaled = Math.round(base * (calibratedPmPoints / BASE_EDGE_FLOOR_POINTS) * 10) / 10;
  return effectiveEdgeFloor(base, scaled);
}

/** An assessment becomes a typed intent. Nothing else can be said. */
export function intentFrom(assessment: Assessment, tempId: number, shares: number): Intent {
  if (!assessment.actionable || assessment.edgePoints === null) {
    return {
      kind: "stand_aside",
      tempId,
      market: assessment.question,
      questionId: assessment.questionId,
      shortfallPoints: assessment.shortfallPoints ?? 0,
      rationale: assessment.rationale,
    };
  }
  const limitCents =
    assessment.outcome === "yes" ? assessment.venueYesCents : 100 - assessment.venueYesCents;
  return {
    kind: "buy",
    tempId,
    market: assessment.question,
    questionId: assessment.questionId,
    outcome: assessment.outcome,
    limitCents,
    shares,
    edgePoints: assessment.edgePoints,
    rationale: assessment.rationale,
  };
}

/**
 * The same assessment read against what it actually costs to buy: the ask
 * after crossing the spread, rounded up to the tick. Edge is measured against
 * the midpoint, but a trade is only actionable on the edge that survives the
 * crossing, so this is the view every order path uses.
 */
export function tradableAssessment(
  assessment: Assessment,
  costCents: number,
  crossEdgePoints: number,
  floorPoints: number,
): Assessment {
  const actionable = crossEdgePoints >= floorPoints;
  return {
    ...assessment,
    venueYesCents:
      assessment.outcome === "yes"
        ? costCents
        : Math.round((100 - costCents) * 10) / 10,
    edgePoints: crossEdgePoints,
    edgeFloorPoints: floorPoints,
    actionable,
    shortfallPoints: actionable ? 0 : Math.round((floorPoints - crossEdgePoints) * 10) / 10,
  };
}

export function contextFor(
  tempId: number,
  events: readonly EmploymentEvent[],
  desk: SupervisorContext["desk"],
  nowMs: number,
  marketExpiryMs?: number,
): SupervisorContext {
  const career = foldCareer(tempId, events);
  const floor = edgeFloorFor(tempId, events);
  const financial = foldFinancial(tempId, events);
  const holdings: Record<string, number> = {};
  for (const p of financial.positions) {
    // Spot holdings have no outcome leg; the sell-what-is-held rule is a
    // prediction-market rule, so spot positions are simply not keyed here.
    if (p.settled || p.outcome === null) continue;
    const key = holdingKey(p.positionId, p.outcome);
    holdings[key] = (holdings[key] ?? 0) + p.shares;
  }
  return {
    tempId,
    rank: career.rank,
    desk,
    edgeFloorPoints: floor.points,
    mandate: { drawdownBps: 400, turnoverTurns: 3 },
    usedDrawdownBps: Math.round(400 * (career.drawdownVsMandate ?? 0)),
    usedTurnoverTurns: Math.round(30 * (career.turnoverVsMandate ?? 0)) / 10,
    bookSizeUsd: 25_000,
    holdings,
    marketSettled: false,
    marketExpiryMs: marketExpiryMs ?? nowMs + DAY,
  };
}

export function adjudicationEvent(
  id: string,
  at: number,
  tempId: number,
  desk: SupervisorContext["desk"],
  market: string,
  verdict: Verdict,
  edgeFloorPoints: number,
): AdjudicationEvent {
  const intent = verdict.intent;
  const sized = intent.kind === "buy" || intent.kind === "sell";
  return {
    id,
    at,
    tempId,
    type: "adjudication",
    desk,
    market,
    intentKind: intent.kind,
    outcome:
      verdict.kind === "refused"
        ? "refused"
        : verdict.kind === "stood_aside"
          ? "stood_aside"
          : verdict.kind,
    reason: verdict.kind === "refused" ? verdict.reason : verdict.kind,
    detail:
      verdict.kind === "refused"
        ? verdict.detail
        : verdict.kind === "stood_aside"
          ? verdict.detail
          : verdict.note,
    shares: sized ? intent.shares : null,
    limitCents: sized ? intent.limitCents : null,
    maxLossCents:
      verdict.kind === "approved" || verdict.kind === "proposal_only"
        ? verdict.maxLossCents
        : sized && intent.kind === "buy"
          ? intent.shares * intent.limitCents
          : null,
    edgePoints: sized ? intent.edgePoints : null,
    edgeFloorPoints,
  };
}

export type { Assessment };
