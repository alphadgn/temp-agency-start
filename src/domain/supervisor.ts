import { z } from "zod";
import type { Desk, Rank } from "./events";
import { DESK_TITLE, RANK_TITLE } from "./events";
import { rankReaches } from "./desks";

/**
 * The Risk Supervisor. A pure function: no I/O, no clock read (the caller
 * passes nowMs), no model call. It receives an already-formed intent and
 * returns a verdict. It never prices anything itself.
 *
 * The order flow is exactly:
 *   assessment -> typed intent -> schema parse -> adjudicate -> (fill | proposal)
 *
 * There is no path to a fill that skips adjudication: `fill` takes an
 * ApprovedVerdict, which only `adjudicate` can produce, so an unadjudicated
 * fill does not typecheck.
 */

/* ------------------------------------------------------------------ intent */

/**
 * The intent union. Exactly three variants: buy an outcome, sell an outcome
 * already held, stand aside.
 *
 * There is no withdrawal, transfer, borrow, short or free-form variant. Those
 * are not refused by a rule: they are unsayable in this type.
 */
export const intentSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("buy"),
    tempId: z.number().int().positive(),
    market: z.string().min(1),
    questionId: z.string().min(1),
    outcome: z.enum(["yes", "no"]),
    /** Limit price in cents for the outcome being bought. */
    limitCents: z.number().finite(),
    shares: z.number().int().positive(),
    edgePoints: z.number().finite(),
    rationale: z.string().min(1),
  }),
  z.object({
    kind: z.literal("sell"),
    tempId: z.number().int().positive(),
    market: z.string().min(1),
    questionId: z.string().min(1),
    outcome: z.enum(["yes", "no"]),
    limitCents: z.number().finite(),
    shares: z.number().int().positive(),
    edgePoints: z.number().finite(),
    rationale: z.string().min(1),
  }),
  /**
   * A spot buy at Kraken. Same pipeline, one venue more: it is parsed and
   * adjudicated by exactly the code below. Deliberately no `leverage`, no
   * `margin` and no sell-short variant: on spot the worst case is the cost,
   * and that is the sentence the approval email makes.
   */
  z.object({
    kind: z.literal("spot_buy"),
    tempId: z.number().int().positive(),
    market: z.string().min(1),
    questionId: z.string().min(1),
    /** Canonical pair, e.g. XBT/USD. */
    pair: z.string().min(3),
    /** Limit price in cents of the quote currency, per unit of the base. */
    limitCents: z.number().finite().positive(),
    /** Units of the base asset. Fractional: spot is not a share. */
    volume: z.number().finite().positive(),
    edgePoints: z.number().finite(),
    rationale: z.string().min(1),
    /**
     * The protective stop the position will carry, cents per unit. Present
     * only when the strategy places one (Perfect Pullback, or a rule with a
     * stop_loss_pct); it must sit below the limit. Without it the worst case
     * stays the whole cost.
     */
    stopCents: z.number().finite().positive().optional(),
    /** Venue fee rate per side (taker), used in the stopped worst case. */
    feeRate: z.number().finite().min(0).max(0.05).optional(),
    /**
     * Present only when the entry was opened by RSI oversold rather than the
     * mean gap. The supervisor re-checks it: rsi must be at or below buyBelow,
     * or the ordinary edge floor applies. Every other check is unchanged.
     */
    rsiSignal: z
      .object({ rsi: z.number().finite().min(0).max(100), buyBelow: z.number().finite().gt(0).max(100) })
      .optional(),
    /**
     * Present only when the entry is a Playbook match. It opens the entry
     * only while the entry is Active (re-read at proposal and decision time);
     * every size, cap and stop check below is unchanged.
     */
    playbookSignal: z.object({ entryId: z.string().uuid(), status: z.string().min(1) }).optional(),
  }),
  z.object({
    kind: z.literal("stand_aside"),
    tempId: z.number().int().positive(),
    market: z.string().min(1),
    questionId: z.string().min(1),
    /** Points short of the floor. Stated, and always logged. */
    shortfallPoints: z.number().finite().nonnegative(),
    rationale: z.string().min(1),
  }),
]);

export type Intent = z.infer<typeof intentSchema>;
export type BuyIntent = Extract<Intent, { kind: "buy" }>;
export type SpotBuyIntent = Extract<Intent, { kind: "spot_buy" }>;
export type SellIntent = Extract<Intent, { kind: "sell" }>;

export type ParseResult =
  { readonly ok: true; readonly intent: Intent } | { readonly ok: false; readonly reason: string };

/** Step 3 of the flow. A malformed intent never reaches adjudication. */
export function parseIntent(raw: unknown): ParseResult {
  const parsed = intentSchema.safeParse(raw);
  if (parsed.success) return { ok: true, intent: parsed.data };
  const first = parsed.error.issues[0];
  return {
    ok: false,
    reason: first
      ? `malformed intent: ${first.path.join(".") || "root"}: ${first.message}`
      : "malformed intent",
  };
}

/* ----------------------------------------------------------------- context */

export interface Mandate {
  /** Ceiling on peak drawdown, in basis points of the book. */
  readonly drawdownBps: number;
  /** Ceiling on turnover, in book turns. */
  readonly turnoverTurns: number;
}

export interface SupervisorContext {
  readonly tempId: number;
  readonly rank: Rank;
  readonly desk: Desk;
  /** The agent's calibrated floor, in points of a cent. */
  readonly edgeFloorPoints: number;
  readonly mandate: Mandate;
  /** Already used against the ceilings above. Career data, not money. */
  readonly usedDrawdownBps: number;
  readonly usedTurnoverTurns: number;
  /** Dollars the mandate is sized against. Used for turnover and exposure. */
  readonly bookSizeUsd: number;
  /** Shares held, by `${questionId}:${outcome}`. Sell can never exceed this. */
  readonly holdings: Readonly<Record<string, number>>;
  readonly marketSettled: boolean;
  readonly marketExpiryMs: number;
}

export function holdingKey(questionId: string, outcome: "yes" | "no"): string {
  return `${questionId}:${outcome}`;
}

/* ---------------------------------------------------------------- verdicts */

export type RefusalReason =
  | "desk_places_nothing"
  | "rank_below_desk"
  | "market_closed"
  | "price_out_of_range"
  | "edge_below_floor"
  | "turnover_ceiling"
  | "drawdown_ceiling"
  | "insufficient_holding";

export const REFUSAL_LABEL: Record<RefusalReason, string> = {
  desk_places_nothing: "desk places nothing",
  rank_below_desk: "rank below desk",
  market_closed: "market settled or expired",
  price_out_of_range: "price outside 1c-99c",
  edge_below_floor: "edge below the calibrated floor",
  turnover_ceiling: "turnover ceiling",
  drawdown_ceiling: "drawdown ceiling",
  insufficient_holding: "sells more than is held",
};

/**
 * Seals. These two symbols are module-private, so no object literal written
 * outside this file can satisfy the verdict types: an unadjudicated fill does
 * not compile. The types stay exported to be read; only construction is shut.
 */
const ADJUDICATED: unique symbol = Symbol("supervisor.adjudicated");
const PROPOSED: unique symbol = Symbol("supervisor.proposed");

/** Approved. Only `adjudicate` constructs this, and only `fill` consumes it. */
export interface ApprovedVerdict {
  readonly [ADJUDICATED]: true;
  readonly kind: "approved";
  readonly intent: BuyIntent | SellIntent | SpotBuyIntent;
  readonly desk: Desk;
  /** Exact, not an estimate: the most a buy can lose is what it cost. */
  readonly maxLossCents: number;
  readonly notionalCents: number;
  readonly adjudicatedAt: number;
  readonly note: string;
}

/** Copilot. It proposes and waits; only the holder's signature completes it. */
export interface ProposalOnlyVerdict {
  readonly [PROPOSED]: true;
  readonly kind: "proposal_only";
  readonly intent: BuyIntent | SellIntent | SpotBuyIntent;
  readonly desk: Desk;
  readonly maxLossCents: number;
  readonly notionalCents: number;
  readonly adjudicatedAt: number;
  readonly note: string;
}

export interface RefusedVerdict {
  readonly kind: "refused";
  readonly intent: Intent;
  readonly reason: RefusalReason;
  readonly detail: string;
  readonly adjudicatedAt: number;
}

export interface StoodAsideVerdict {
  readonly kind: "stood_aside";
  readonly intent: Extract<Intent, { kind: "stand_aside" }>;
  readonly detail: string;
  readonly adjudicatedAt: number;
}

export type Verdict = ApprovedVerdict | ProposalOnlyVerdict | RefusedVerdict | StoodAsideVerdict;

function refuse(
  intent: Intent,
  reason: RefusalReason,
  detail: string,
  nowMs: number,
): RefusedVerdict {
  return { kind: "refused", intent, reason, detail, adjudicatedAt: nowMs };
}

/**
 * Step 4. Every rule returns a named reason on refusal, and every verdict -
 * refusals included: is meant to be appended to the record by the caller.
 */
export function adjudicate(intent: Intent, ctx: SupervisorContext, nowMs: number): Verdict {
  if (intent.kind === "stand_aside") {
    return {
      kind: "stood_aside",
      intent,
      detail: `stood aside, ${intent.shortfallPoints.toFixed(1)}pt short of the ${ctx.edgeFloorPoints.toFixed(1)}pt floor`,
      adjudicatedAt: nowMs,
    };
  }

  // Rank and desk permit the action at all.
  if (!rankReaches(ctx.rank, ctx.desk)) {
    return refuse(
      intent,
      "rank_below_desk",
      `${RANK_TITLE[ctx.rank]} has not reached the ${DESK_TITLE[ctx.desk]} desk`,
      nowMs,
    );
  }
  if (ctx.desk === "research" || ctx.desk === "training") {
    return refuse(
      intent,
      "desk_places_nothing",
      `the ${DESK_TITLE[ctx.desk]} desk places nothing; it forms views and records decisions`,
      nowMs,
    );
  }

  // A settled or expired market is refused.
  if (ctx.marketSettled || nowMs >= ctx.marketExpiryMs) {
    return refuse(
      intent,
      "market_closed",
      ctx.marketSettled ? "market has settled" : "market has expired",
      nowMs,
    );
  }

  // Price sanity. A prediction share pays 100c so its price lives inside the
  // range; a spot price does not, and only has to be a real positive price.
  if (intent.kind === "spot_buy") {
    if (!(intent.limitCents > 0) || !Number.isFinite(intent.limitCents)) {
      return refuse(intent, "price_out_of_range", "the spot limit is not a positive price", nowMs);
    }
  } else if (!(intent.limitCents >= 1 && intent.limitCents <= 99)) {
    return refuse(
      intent,
      "price_out_of_range",
      `quote ${intent.limitCents}c is outside 1c-99c`,
      nowMs,
    );
  }

  // Sell only what is held, never more.
  if (intent.kind === "sell") {
    const held = ctx.holdings[holdingKey(intent.questionId, intent.outcome)] ?? 0;
    if (intent.shares > held) {
      return refuse(
        intent,
        "insufficient_holding",
        `sell of ${intent.shares} against ${held} held; there is no borrow on a prediction share`,
        nowMs,
      );
    }
  }

  // Edge at or above the agent's calibrated floor, or a spot buy opened by
  // RSI oversold (re-checked here, never taken on trust), or an Active
  // Playbook match (a setup that passed the full gate).
  const rsiEntry = intent.kind === "spot_buy" && intent.rsiSignal !== undefined && intent.rsiSignal.rsi <= intent.rsiSignal.buyBelow;
  const playbookEntry = intent.kind === "spot_buy" && intent.playbookSignal?.status === "active";
  if (!rsiEntry && !playbookEntry && intent.edgePoints < ctx.edgeFloorPoints) {
    return refuse(
      intent,
      "edge_below_floor",
      `edge ${intent.edgePoints.toFixed(1)}pt is under the ${ctx.edgeFloorPoints.toFixed(1)}pt calibrated floor`,
      nowMs,
    );
  }

  const notionalCents =
    intent.kind === "spot_buy"
      ? intent.volume * intent.limitCents
      : intent.shares * intent.limitCents;
  const notionalUsd = notionalCents / 100;

  // Size against remaining turnover.
  const remainingTurns = ctx.mandate.turnoverTurns - ctx.usedTurnoverTurns;
  const turnsThisOrder = ctx.bookSizeUsd > 0 ? notionalUsd / ctx.bookSizeUsd : Infinity;
  if (turnsThisOrder > remainingTurns) {
    return refuse(
      intent,
      "turnover_ceiling",
      `order is ${turnsThisOrder.toFixed(2)} turns against ${remainingTurns.toFixed(2)} turns left of a ${ctx.mandate.turnoverTurns.toFixed(2)} turn ceiling`,
      nowMs,
    );
  }

  // Resulting exposure against remaining drawdown. For a buy with no stop the
  // worst case is exactly the cost; with a protective stop it is the distance
  // to the stop plus fees on both sides; a sell loses nothing further.
  const maxLossCents = worstCaseCents(intent);
  const exposureBps =
    ctx.bookSizeUsd > 0 ? (maxLossCents / 100 / ctx.bookSizeUsd) * 10_000 : Infinity;
  const remainingBps = ctx.mandate.drawdownBps - ctx.usedDrawdownBps;
  if (intent.kind === "spot_buy" && intent.stopCents !== undefined && !(intent.stopCents < intent.limitCents)) {
    return refuse(intent, "price_out_of_range", "the protective stop is not below the entry", nowMs);
  }
  if (exposureBps > remainingBps) {
    return refuse(
      intent,
      "drawdown_ceiling",
      `worst case ${Math.round(exposureBps)}bp against ${Math.round(remainingBps)}bp left of a ${ctx.mandate.drawdownBps}bp ceiling`,
      nowMs,
    );
  }

  const shared = {
    intent,
    desk: ctx.desk,
    maxLossCents,
    notionalCents,
    adjudicatedAt: nowMs,
  } as const;

  // Copilot may only propose. It cannot fill on its own.
  if (ctx.desk === "copilot") {
    return {
      [PROPOSED]: true,
      kind: "proposal_only",
      ...shared,
      note: "Copilot desk: cleared to propose only. The holder's signature is the only thing that completes it.",
    };
  }

  return {
    [ADJUDICATED]: true,
    kind: "approved",
    ...shared,
    note:
      ctx.desk === "research_ii"
        ? "Research Desk II: cleared inside the strategy's caps."
        : "The Floor: cleared inside the standing mandate.",
  };
}

/* -------------------------------------------------------------------- fill */

export interface Fill {
  readonly positionId: string;
  readonly tempId: number;
  readonly market: string;
  readonly questionId: string;
  /** Null on spot: buying an asset outright has no outcome to pick. */
  readonly outcome: "yes" | "no" | null;
  readonly side: "buy" | "sell" | "spot_buy";
  /** Shares on a prediction market; units of the base asset on spot. */
  readonly shares: number;
  readonly priceCents: number;
  /** Exact, not an estimate: the most this can lose is what it cost. */
  readonly maxLossCents: number;
  readonly at: number;
}

/**
 * The only function that produces a fill, and it takes an ApprovedVerdict.
 * A caller holding a refusal, a proposal or a raw intent cannot reach it.
 */
export function fill(verdict: ApprovedVerdict, positionId: string): Fill {
  const { intent } = verdict;
  return {
    positionId,
    tempId: intent.tempId,
    market: intent.market,
    questionId: intent.questionId,
    outcome: intent.kind === "spot_buy" ? null : intent.outcome,
    side: intent.kind,
    shares: intent.kind === "spot_buy" ? intent.volume : intent.shares,
    priceCents: intent.limitCents,
    maxLossCents: verdict.maxLossCents,
    at: verdict.adjudicatedAt,
  };
}

/**
 * The signing path's one bridge: a Copilot proposal becomes approved only
 * once the holder's own wallet has signed the exact order. The receipt is
 * required, so nothing can promote a proposal without one.
 */
export function approveWithSignature(
  proposal: ProposalOnlyVerdict,
  receipt: { readonly signature: string; readonly at: number },
): ApprovedVerdict {
  return {
    [ADJUDICATED]: true,
    kind: "approved",
    intent: proposal.intent,
    desk: proposal.desk,
    maxLossCents: proposal.maxLossCents,
    notionalCents: proposal.notionalCents,
    adjudicatedAt: receipt.at,
    note: `signed by the holder: ${receipt.signature.slice(0, 18)}…`,
  };
}


/**
 * The most this order can lose, in cents. No stop: the whole cost (spot has
 * no leverage, so that is the ceiling). With a protective stop below the
 * entry: (entry - stop) x qty plus the fee on the entry and on the stop sale.
 * A sell can lose nothing further.
 */
export function worstCaseCents(intent: Intent): number {
  if (intent.kind === "sell" || intent.kind === "stand_aside") return 0;
  if (intent.kind === "buy") return intent.shares * intent.limitCents;
  const cost = intent.volume * intent.limitCents;
  if (intent.stopCents === undefined || !(intent.stopCents < intent.limitCents)) return cost;
  const fee = intent.feeRate ?? 0;
  const stopped = (intent.limitCents - intent.stopCents) * intent.volume + fee * cost + fee * intent.stopCents * intent.volume;
  return Math.min(cost, stopped);
}

/**
 * When the drawdown ceiling refuses an order: the largest stake (USD of
 * cost) that would fit what is left of the ceiling, at the same loss per
 * dollar. Pure arithmetic for the holder; it changes no ceiling.
 */
export function stakeThatFitsUsd(intent: Intent, ctx: Pick<SupervisorContext, "mandate" | "usedDrawdownBps" | "bookSizeUsd">): number {
  if (intent.kind !== "spot_buy" && intent.kind !== "buy") return 0;
  const notional = intent.kind === "spot_buy" ? intent.volume * intent.limitCents : intent.shares * intent.limitCents;
  const worst = worstCaseCents(intent);
  if (!(notional > 0) || !(worst > 0)) return 0;
  const remainingUsd = (Math.max(0, ctx.mandate.drawdownBps - ctx.usedDrawdownBps) / 10_000) * ctx.bookSizeUsd;
  return Math.floor((remainingUsd / (worst / notional)) * 100) / 100;
}
