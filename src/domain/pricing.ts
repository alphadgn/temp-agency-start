/**
 * The pricing model. Pure: no I/O, no clock read, no network. The caller
 * passes the instant in.
 *
 * A crypto-settled question pays $1 if it resolves your way and nothing if it
 * does not. Price it from spot, annualised realised volatility and time
 * remaining, treat the underlying as lognormal, and compare the result to
 * what the venue charges. The gap is the trade.
 *
 * Everything the model outputs is in cents. A share pays 100c. Never a
 * percentage.
 */

export type QuestionDirection = "above" | "below";

export type QuestionKind = "terminal" | "barrier" | "corridor";

interface QuestionBase {
  readonly id: string;
  readonly text: string;
  readonly symbol: string;
  /** Epoch milliseconds at which the question settles. */
  readonly expiryMs: number;
}

/** "Be above/below $X on <date>" — settles on the price at expiry. */
export interface TerminalQuestion extends QuestionBase {
  readonly kind: "terminal";
  readonly strike: number;
  readonly direction: QuestionDirection;
}

/** "Reach / dip to $X by <date>" — settles if the path ever trades through. */
export interface BarrierQuestion extends QuestionBase {
  readonly kind: "barrier";
  readonly barrier: number;
  /** Taken from the verb, never from where spot sits today. */
  readonly towards: "up" | "down";
}

/** "Between $X and $Y on <date>" — settles on the price at expiry. */
export interface CorridorQuestion extends QuestionBase {
  readonly kind: "corridor";
  readonly low: number;
  readonly high: number;
}

export type Question = TerminalQuestion | BarrierQuestion | CorridorQuestion;


export interface MarketQuote {
  readonly questionId: string;
  /** What the venue charges for YES, in cents. */
  readonly venueYesCents: number;
  readonly spot: number;
  /** Most recent closes, oldest first, used for realised volatility. */
  readonly closes: readonly number[];
  /** Bars per year for the close series above. */
  readonly barsPerYear: number;
}

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

/**
 * Standard normal CDF, Abramowitz-Stegun 26.2.17. No stats library.
 * Absolute error below 7.5e-8.
 */
export function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * z);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-z * z);
  return 0.5 * (1 + sign * y);
}

/** Annualised realised volatility from a close series. Log returns, no drift. */
export function realisedVolatility(closes: readonly number[], barsPerYear: number): number | null {
  if (closes.length < 3) return null;
  const returns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1]!;
    const cur = closes[i]!;
    if (prev <= 0 || cur <= 0) return null;
    returns.push(Math.log(cur / prev));
  }
  const mean = returns.reduce((s, r) => s + r, 0) / returns.length;
  const variance = returns.reduce((s, r) => s + (r - mean) * (r - mean), 0) / (returns.length - 1);
  return Math.sqrt(variance) * Math.sqrt(barsPerYear);
}

export function yearsRemaining(expiryMs: number, nowMs: number): number {
  return (expiryMs - nowMs) / YEAR_MS;
}

/**
 * Probability the question resolves YES, 0-1.
 * d2 = (ln(spot/strike) - 0.5 sigma^2 T) / (sigma sqrt(T)); above = N(d2).
 * Returns null when the inputs cannot support a price.
 */
export function modelProbability(args: {
  spot: number;
  strike: number;
  sigma: number;
  tYears: number;
  direction: QuestionDirection;
}): number | null {
  const { spot, strike, sigma, tYears, direction } = args;
  if (!(spot > 0) || !(strike > 0) || !(sigma > 0) || !(tYears > 0)) return null;
  const d2 = (Math.log(spot / strike) - 0.5 * sigma * sigma * tYears) / (sigma * Math.sqrt(tYears));
  const above = normalCdf(d2);
  return direction === "above" ? above : 1 - above;
}

/**
 * Probability the path EVER touches the barrier before expiry ("reach $X by
 * <date>"). Continuous monitoring, same drift convention as modelProbability
 * (nu = -sigma^2/2).
 */
export function touchProbability(args: {
  spot: number;
  barrier: number;
  sigma: number;
  tYears: number;
  /** From the question's wording, NOT from the sign of log(barrier/spot). */
  towards: "up" | "down";
}): number | null {
  const { spot, barrier, sigma, tYears, towards } = args;
  if (!(spot > 0) || !(barrier > 0) || !(sigma > 0) || !(tYears > 0)) return null;
  const nu = -0.5 * sigma * sigma;
  const b = Math.log(barrier / spot);
  const sd = sigma * Math.sqrt(tYears);
  if (towards === "up") {
    if (b <= 0) return 1; // already through
    return (
      normalCdf((-b + nu * tYears) / sd) +
      Math.exp((2 * nu * b) / (sigma * sigma)) * normalCdf((-b - nu * tYears) / sd)
    );
  }
  if (b >= 0) return 1; // already through
  return (
    normalCdf((b - nu * tYears) / sd) +
    Math.exp((2 * nu * b) / (sigma * sigma)) * normalCdf((b + nu * tYears) / sd)
  );
}

/** P(low < S_T < high) at expiry. N(d2) is P(S_T > K), so it is a difference. */
export function corridorProbability(args: {
  spot: number;
  low: number;
  high: number;
  sigma: number;
  tYears: number;
}): number | null {
  const { spot, low, high, sigma, tYears } = args;
  if (!(high > low)) return null;
  const aboveLow = modelProbability({ spot, strike: low, sigma, tYears, direction: "above" });
  const aboveHigh = modelProbability({ spot, strike: high, sigma, tYears, direction: "above" });
  if (aboveLow === null || aboveHigh === null) return null;
  return Math.max(0, Math.min(1, aboveLow - aboveHigh));
}

/** Cents, one decimal. A probability of 0.383 is 38.3c. */
export function probabilityToCents(p: number): number {
  return Math.round(p * 1000) / 10;
}

function money(value: number): string {
  return `$${value.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

function daysText(tYears: number): string {
  const days = tYears * 365;
  return days < 2 ? `${(days * 24).toFixed(0)}h` : `${days.toFixed(0)}d`;
}


export interface Assessment {
  readonly questionId: string;
  readonly question: string;
  readonly spot: number;
  /** Annualised realised volatility, as a fraction (0.62 = 62% a year). */
  readonly sigma: number | null;
  readonly tYears: number;
  /** The model's own price for YES, in cents. null when unpriceable. */
  readonly modelYesCents: number | null;
  readonly venueYesCents: number;
  /**
   * The outcome worth buying, if any. Taking the other side means buying NO.
   * There is no short: a prediction share cannot be borrowed.
   */
  readonly outcome: "yes" | "no";
  /** Model minus venue for the named outcome, in points of a cent. */
  readonly edgePoints: number | null;
  readonly edgeFloorPoints: number;
  readonly actionable: boolean;
  /** Points still needed to clear the floor. 0 when actionable. */
  readonly shortfallPoints: number | null;
  readonly rationale: string;
}

/**
 * Form a view on one question. Buying the opposite outcome is how you take
 * the other side; nothing here can express a short or a borrow.
 */
export function assess(
  question: Question,
  quote: MarketQuote,
  nowMs: number,
  edgeFloorPoints: number,
): Assessment {
  const sigma = realisedVolatility(quote.closes, quote.barsPerYear);
  const tYears = yearsRemaining(question.expiryMs, nowMs);

  let p: number | null = null;
  let alreadyThrough = false;
  if (sigma !== null) {
    if (question.kind === "terminal") {
      p = modelProbability({
        spot: quote.spot,
        strike: question.strike,
        sigma,
        tYears,
        direction: question.direction,
      });
    } else if (question.kind === "barrier") {
      p = touchProbability({
        spot: quote.spot,
        barrier: question.barrier,
        sigma,
        tYears,
        towards: question.towards,
      });
      // Spot is already past the barrier: the venue simply has not settled it
      // yet. That is a settlement lag, not an edge, so it gets no model price.
      if (p === 1) {
        alreadyThrough = true;
        p = null;
      }
    } else {
      p = corridorProbability({
        spot: quote.spot,
        low: question.low,
        high: question.high,
        sigma,
        tYears,
      });
    }
  }
  const modelYesCents = p === null ? null : probabilityToCents(p);

  if (modelYesCents === null) {
    return {
      questionId: question.id,
      question: question.text,
      spot: quote.spot,
      sigma,
      tYears,
      modelYesCents: null,
      venueYesCents: quote.venueYesCents,
      outcome: "yes",
      edgePoints: null,
      edgeFloorPoints,
      actionable: false,
      shortfallPoints: null,
      rationale: alreadyThrough
        ? "spot is already through the barrier and the venue has not settled it yet"
        : tYears <= 0
          ? "expired: no time remaining, so the model has nothing to price"
          : "unpriced: not enough bar history to measure realised volatility",
    };
  }


  const yesEdge = Math.round((modelYesCents - quote.venueYesCents) * 10) / 10;
  const noEdge = Math.round((100 - modelYesCents - (100 - quote.venueYesCents)) * 10) / 10;
  const outcome: "yes" | "no" = yesEdge >= noEdge ? "yes" : "no";
  const edgePoints = outcome === "yes" ? yesEdge : noEdge;
  const actionable = edgePoints >= edgeFloorPoints;
  const shortfall = actionable ? 0 : Math.round((edgeFloorPoints - edgePoints) * 10) / 10;
  const buyCents = outcome === "yes" ? quote.venueYesCents : 100 - quote.venueYesCents;
  const modelCents =
    outcome === "yes" ? modelYesCents : Math.round((100 - modelYesCents) * 10) / 10;

  const shape =
    question.kind === "barrier"
      ? `barrier: ${modelYesCents.toFixed(1)}c to touch ${money(question.barrier)} within ${daysText(tYears)} against a venue price of ${quote.venueYesCents}c`
      : question.kind === "corridor"
        ? `corridor: ${modelYesCents.toFixed(1)}c to settle between ${money(question.low)} and ${money(question.high)} in ${daysText(tYears)} against a venue price of ${quote.venueYesCents}c`
        : `terminal: ${modelYesCents.toFixed(1)}c to settle ${question.direction} ${money(question.strike)} in ${daysText(tYears)} against a venue price of ${quote.venueYesCents}c`;

  return {
    questionId: question.id,
    question: question.text,
    spot: quote.spot,
    sigma,
    tYears,
    modelYesCents,
    venueYesCents: quote.venueYesCents,
    outcome,
    edgePoints,
    edgeFloorPoints,
    actionable,
    shortfallPoints: shortfall,
    rationale: actionable
      ? `${shape}; buy ${outcome.toUpperCase()} at ${buyCents}c against a model of ${modelCents}c, edge ${edgePoints.toFixed(1)}pt over a ${edgeFloorPoints.toFixed(1)}pt floor`
      : `${shape}; edge ${edgePoints.toFixed(1)}pt is ${shortfall.toFixed(1)}pt under the ${edgeFloorPoints.toFixed(1)}pt floor, stand aside`,
  };

}

/** The base floor every agent starts from, in points of a cent. */
export const BASE_EDGE_FLOOR_POINTS = 6;
const MAX_FLOOR_POINTS = 12;
const MIN_FLOOR_POINTS = 4;

export interface ClosedPosition {
  /** Dollars paid for the position. */
  readonly costUsd: number;
  /** Dollars it settled at. */
  readonly proceedsUsd: number;
}

export interface EdgeFloor {
  readonly points: number;
  readonly basePoints: number;
  readonly closedCount: number;
  /** Realised return on closed cost, as a fraction. null with no closed book. */
  readonly bookReturn: number | null;
  readonly rationale: string;
}

/**
 * Calibrate the floor from the agent's own closed positions.
 *
 * The direction is not negotiable: a LOSING book must demand a BIGGER edge
 * before acting, and a WINNING book may accept a smaller one. Never the
 * other way round. Positions with no usable settlement price are not passed
 * in at all; they are never treated as zero.
 */
export function calibrateEdgeFloor(closed: readonly ClosedPosition[]): EdgeFloor {
  if (closed.length === 0) {
    return {
      points: BASE_EDGE_FLOOR_POINTS,
      basePoints: BASE_EDGE_FLOOR_POINTS,
      closedCount: 0,
      bookReturn: null,
      rationale: "no closed positions yet, so the floor stays at the base 6.0pt",
    };
  }

  const cost = closed.reduce((s, p) => s + p.costUsd, 0);
  const net = closed.reduce((s, p) => s + (p.proceedsUsd - p.costUsd), 0);
  if (cost <= 0) {
    return {
      points: BASE_EDGE_FLOOR_POINTS,
      basePoints: BASE_EDGE_FLOOR_POINTS,
      closedCount: closed.length,
      bookReturn: null,
      rationale: "closed book has no cost to measure against, floor stays at 6.0pt",
    };
  }

  const bookReturn = net / cost;
  // Losing book -> floor rises. Winning book -> floor falls, but never below 4pt.
  const scaled = BASE_EDGE_FLOOR_POINTS * (1 - Math.max(-1, Math.min(1, bookReturn)));
  const points =
    Math.round(Math.max(MIN_FLOOR_POINTS, Math.min(MAX_FLOOR_POINTS, scaled)) * 10) / 10;

  return {
    points,
    basePoints: BASE_EDGE_FLOOR_POINTS,
    closedCount: closed.length,
    bookReturn,
    rationale:
      bookReturn < 0
        ? `closed book is down ${(Math.abs(bookReturn) * 100).toFixed(1)}% on cost across ${closed.length} positions, so the floor rises from 6.0pt to ${points.toFixed(1)}pt`
        : bookReturn > 0
          ? `closed book is up ${(bookReturn * 100).toFixed(1)}% on cost across ${closed.length} positions, so the floor eases from 6.0pt to ${points.toFixed(1)}pt`
          : `closed book is flat across ${closed.length} positions, floor stays at ${points.toFixed(1)}pt`,
  };
}

/** Cents with one decimal, for model output. Unknown stays "unpriced". */
export function formatModelCents(cents: number | null): string {
  if (cents === null) return "unpriced";
  return `${cents.toFixed(1)}c`;
}

export function formatPoints(points: number | null): string {
  if (points === null) return "unpriced";
  return `${points.toFixed(1)}pt`;
}

export function formatTimeRemaining(tYears: number): string {
  if (tYears <= 0) return "expired";
  const hours = tYears * 365 * 24;
  if (hours < 48) return `${hours.toFixed(1)}h remaining`;
  return `${(hours / 24).toFixed(1)}d remaining`;
}
