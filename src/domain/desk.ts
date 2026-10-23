import { foldCareer } from "./career";
import { foldFinancial } from "./financial";
import type { AdjudicationEvent, Desk, EmploymentEvent, Rank } from "./events";
import { DESK_RANK_FLOOR, rankReaches } from "./desks";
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

/**
 * The desk a TEMP actually works. With Automatic on the owner has authorised
 * trading, so Research/Training postings work Research Desk II; otherwise the
 * rank ladder decides, as before.
 */
export function workingDesk(rank: Rank, posted: Desk, ownerCleared: boolean): Desk {
  if (ownerCleared) return posted === "research" || posted === "training" ? "research_ii" : posted;
  if (rankReaches(rank, posted)) return posted;
  if (rankReaches(rank, "floor")) return "floor";
  if (rankReaches(rank, "copilot")) return "copilot";
  if (rankReaches(rank, "research_ii")) return "research_ii";
  return "research";
}

/**
 * The owner's rule sizes the book: it is the daily cap, and one order may
 * commit up to it (turnover). The TEMP's drawdown ceiling and what it has
 * already used are kept exactly as the record says: never raised, never
 * removed. Per-trade stake, running daily spend, open positions and exposure
 * are still enforced by evaluateSpotRule / capBreach and again in confirmCore.
 */
export function ownerMandateContext(
  base: SupervisorContext,
  args: { readonly desk: SupervisorContext["desk"]; readonly edgeFloorPoints: number; readonly dailyCapUsd: number; readonly ownerCleared: boolean },
): SupervisorContext {
  const rank = args.ownerCleared && !rankReaches(base.rank, args.desk) ? DESK_RANK_FLOOR[args.desk] : base.rank;
  return {
    ...base, rank, desk: args.desk, edgeFloorPoints: args.edgeFloorPoints, bookSizeUsd: args.dailyCapUsd,
    // No hidden fixed drawdown ceiling on the holder's own trades: the account
    // risk budget (equity minus the holder's minimum balance, in evaluateSpotRule)
    // replaces it. Career drawdown is still folded from the record for XP only.
    mandate: { drawdownBps: Number.POSITIVE_INFINITY, turnoverTurns: 1 }, usedDrawdownBps: 0, usedTurnoverTurns: 0,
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


/**
 * The line My Desk shows when the drawdown ceiling refuses an order: the
 * stake that would fit and how it compares with the venue's minimum order.
 * It never changes the ceiling; it tells the holder whether the account is
 * too small for the strategy's settings.
 */
export function ceilingFitLine(args: {
  readonly label: string;
  readonly venueName: string;
  readonly worstCaseUsd: number;
  readonly fitStakeUsd: number;
  readonly ctx: Pick<SupervisorContext, "mandate" | "usedDrawdownBps" | "bookSizeUsd">;
  /** The venue's minimum order in USD; null when unknown. */
  readonly minOrderUsd: number | null;
}): string {
  const { ctx } = args;
  const leftUsd = (Math.max(0, ctx.mandate.drawdownBps - ctx.usedDrawdownBps) / 10_000) * ctx.bookSizeUsd;
  const head = `${args.label}: drawdown ceiling: worst case $${args.worstCaseUsd.toFixed(2)} is over the $${leftUsd.toFixed(2)} left of the ${ctx.mandate.drawdownBps}bp ceiling on a $${ctx.bookSizeUsd.toFixed(2)} book; a stake of $${args.fitStakeUsd.toFixed(2)} would fit`;
  if (args.minOrderUsd === null) return `${head}; ${args.venueName} minimum order unknown`;
  return args.fitStakeUsd < args.minOrderUsd
    ? `${head}, below ${args.venueName}'s $${args.minOrderUsd.toFixed(2)} minimum order: the account is too small for this strategy's settings`
    : `${head}, above ${args.venueName}'s $${args.minOrderUsd.toFixed(2)} minimum order: lower max_stake_usd to $${args.fitStakeUsd.toFixed(2)} or add a stop to trade`;
}
