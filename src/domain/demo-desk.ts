import { foldCareer } from "./career";
import { foldFinancial } from "./financial";
import type { AdjudicationEvent, EmploymentEvent } from "./events";
import {
  assess,
  calibrateEdgeFloor,
  type Assessment,
  type ClosedPosition,
  type EdgeFloor,
  type MarketQuote,
  type Question,
} from "./pricing";
import {
  adjudicate,
  holdingKey,
  parseIntent,
  type Intent,
  type SupervisorContext,
  type Verdict,
} from "./supervisor";
import { INTEL, noteId, type IntelBasis, type IntelStance } from "./intel";
import { DEMO_EVENTS, DEMO_NOW, DEMO_TEMPS } from "./seed";


/**
 * The seeded desk: questions, bar history, and the record the order flow
 * produced. Deterministic — the generator is seeded, DEMO_NOW is fixed, and
 * nothing here reads a clock or the network at render time.
 */

const HOUR = 3_600_000;
const DAY = 86_400_000;

export const DEMO_QUESTIONS: readonly Question[] = [
  {
    id: "Q-BTC-80K",
    text: "Will BTC be above $80,000 on Friday?",
    symbol: "BTC",
    strike: 80_000,
    direction: "above",
    expiryMs: DEMO_NOW + 3 * DAY,
  },
  {
    id: "Q-BTC-92K5",
    text: "Will BTC be above $92,500 on 31 Oct?",
    symbol: "BTC",
    strike: 92_500,
    direction: "above",
    expiryMs: DEMO_NOW + 63 * DAY,
  },
  {
    id: "Q-ETH-2600",
    text: "Will ETH be below $2,600 on 15 Sep?",
    symbol: "ETH",
    strike: 2_600,
    direction: "below",
    expiryMs: DEMO_NOW + 17 * DAY,
  },
  {
    id: "Q-ETH-2900",
    text: "Will ETH be above $2,900 on Friday?",
    symbol: "ETH",
    strike: 2_900,
    direction: "above",
    expiryMs: DEMO_NOW + 3 * DAY,
  },
  {
    id: "Q-SOL-180",
    text: "Will SOL be above $180 on Friday?",
    symbol: "SOL",
    strike: 180,
    direction: "above",
    expiryMs: DEMO_NOW + 3 * DAY,
  },
];

/** Seeded bar history: 96 half-hour closes per symbol. No network. */
function bars(seed: number, start: number, drift: number, shock: number): number[] {
  let a = seed >>> 0;
  const rnd = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [start];
  for (let i = 1; i < 96; i++) {
    const step = drift + (rnd() - 0.5) * shock;
    out.push(Math.round(out[i - 1]! * (1 + step) * 100) / 100);
  }
  return out;
}

/** 96 half-hour bars a day: 48 * 365 bars a year. */
const BARS_PER_YEAR = 48 * 365;

export const DEMO_QUOTES: readonly MarketQuote[] = [
  {
    questionId: "Q-BTC-80K",
    venueYesCents: 86,
    spot: 0,
    closes: bars(101, 84_200, 0.00004, 0.0075),
    barsPerYear: BARS_PER_YEAR,
  },
  {
    questionId: "Q-BTC-92K5",
    venueYesCents: 18,
    spot: 0,
    closes: bars(102, 84_200, 0.00004, 0.0075),
    barsPerYear: BARS_PER_YEAR,
  },
  {
    questionId: "Q-ETH-2600",
    venueYesCents: 42,
    spot: 0,
    closes: bars(103, 2_780, -0.00002, 0.0098),
    barsPerYear: BARS_PER_YEAR,
  },
  {
    questionId: "Q-ETH-2900",
    venueYesCents: 22,
    spot: 0,
    closes: bars(104, 2_780, -0.00002, 0.0098),
    barsPerYear: BARS_PER_YEAR,
  },
  {
    questionId: "Q-SOL-180",
    venueYesCents: 22,
    spot: 0,
    closes: bars(105, 176.4, 0.00003, 0.0121),
    barsPerYear: BARS_PER_YEAR,
  },
].map((q) => ({ ...q, spot: q.closes[q.closes.length - 1]! }));

export function quoteFor(questionId: string): MarketQuote | undefined {
  return DEMO_QUOTES.find((q) => q.questionId === questionId);
}

export function questionFor(questionId: string): Question | undefined {
  return DEMO_QUESTIONS.find((q) => q.id === questionId);
}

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
export function edgeFloorFor(tempId: number, events: readonly EmploymentEvent[]): EdgeFloor {
  return calibrateEdgeFloor(closedPositions(tempId, events));
}

/** Step 1: assessments over the whole question set at one instant. */
export function deskAssessments(nowMs: number, floorPoints: number): readonly Assessment[] {
  return DEMO_QUESTIONS.map((q) => {
    const quote = quoteFor(q.id)!;
    return assess(q, quote, nowMs, floorPoints);
  });
}

/** Step 2: an assessment becomes a typed intent. Nothing else can be said. */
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

export function contextFor(
  tempId: number,
  events: readonly EmploymentEvent[],
  desk: SupervisorContext["desk"],
  questionId: string,
  nowMs: number,
): SupervisorContext {
  const career = foldCareer(tempId, events);
  const floor = edgeFloorFor(tempId, events);
  const financial = foldFinancial(tempId, events);
  const holdings: Record<string, number> = {};
  for (const p of financial.positions) {
    if (p.settled) continue;
    const key = holdingKey(p.positionId, p.outcome);
    holdings[key] = (holdings[key] ?? 0) + p.shares;
  }
  const question = questionFor(questionId);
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
    marketExpiryMs: question?.expiryMs ?? nowMs + DAY,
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

/** A malformed intent, rejected at the parse step and logged as such. */
function malformedEvent(
  id: string,
  at: number,
  tempId: number,
  desk: SupervisorContext["desk"],
  market: string,
  reason: string,
): AdjudicationEvent {
  return {
    id,
    at,
    tempId,
    type: "adjudication",
    desk,
    market,
    intentKind: "malformed",
    outcome: "malformed",
    reason: "schema parse failed",
    detail: reason,
    shares: null,
    limitCents: null,
    maxLossCents: null,
    edgePoints: null,
    edgeFloorPoints: null,
  };
}

/**
 * Run the real flow over the seeded book so the record already shows what the
 * supervisor did — approvals, proposals, stand-asides and refusals.
 */
function buildSupervisorEvents(): readonly EmploymentEvent[] {
  const out: EmploymentEvent[] = [];
  let n = 0;
  const nextId = () => `sup-${(++n).toString().padStart(4, "0")}`;

  DEMO_TEMPS.forEach((temp, ti) => {
    const desk = temp.desk;
    const floor = edgeFloorFor(temp.tempId, DEMO_EVENTS);
    const at0 = DEMO_NOW - (6 - ti) * 3 * HOUR;
    const assessments = deskAssessments(at0, floor.points);

    assessments.forEach((assessment, ai) => {
      const at = at0 + ai * 11 * 60_000;
      const shares = 60 + ((temp.tempId + ai * 7) % 5) * 30;
      const intent = intentFrom(assessment, temp.tempId, shares);
      const parsed = parseIntent(intent);
      if (!parsed.ok) {
        out.push(
          malformedEvent(nextId(), at, temp.tempId, desk, assessment.question, parsed.reason),
        );
        return;
      }
      const ctx = contextFor(temp.tempId, DEMO_EVENTS, desk, assessment.questionId, at);
      const verdict = adjudicate(parsed.intent, ctx, at);
      out.push(
        adjudicationEvent(
          nextId(),
          at,
          temp.tempId,
          desk,
          assessment.question,
          verdict,
          floor.points,
        ),
      );
    });

    // One deliberately oversized order per TEMP, so the record shows the
    // supervisor turning something down on size rather than on price.
    const oversize: Intent = {
      kind: "buy",
      tempId: temp.tempId,
      market: DEMO_QUESTIONS[ti % DEMO_QUESTIONS.length]!.text,
      questionId: DEMO_QUESTIONS[ti % DEMO_QUESTIONS.length]!.id,
      outcome: "yes",
      limitCents: 62,
      shares: 40_000,
      edgePoints: 9.4,
      rationale: "size test against the standing mandate",
    };
    const at1 = at0 + 90 * 60_000;
    const parsedOversize = parseIntent(oversize);
    if (parsedOversize.ok) {
      const ctx = contextFor(temp.tempId, DEMO_EVENTS, desk, oversize.questionId, at1);
      out.push(
        adjudicationEvent(
          nextId(),
          at1,
          temp.tempId,
          desk,
          oversize.market,
          adjudicate(parsedOversize.intent, ctx, at1),
          floor.points,
        ),
      );
    }

    // A malformed intent: a price that is not a number never reaches the rules.
    const bad = parseIntent({
      kind: "buy",
      tempId: temp.tempId,
      market: DEMO_QUESTIONS[(ti + 1) % DEMO_QUESTIONS.length]!.text,
      questionId: DEMO_QUESTIONS[(ti + 1) % DEMO_QUESTIONS.length]!.id,
      outcome: "yes",
      limitCents: "sixty two",
      shares: 100,
      edgePoints: 7.1,
      rationale: "feed handler emitted a string price",
    });
    if (!bad.ok) {
      out.push(
        malformedEvent(
          nextId(),
          at0 + 105 * 60_000,
          temp.tempId,
          desk,
          DEMO_QUESTIONS[(ti + 1) % DEMO_QUESTIONS.length]!.text,
          bad.reason,
        ),
      );
    }
  });

  return out.sort((a, b) => a.at - b.at);
}

export const DEMO_SUPERVISOR_EVENTS: readonly EmploymentEvent[] = buildSupervisorEvents();

/* ------------------------------------------------------------ desk intel */

interface SeedNote {
  readonly tempId: number;
  readonly questionId: string;
  readonly minutesAgo: number;
  readonly stance: IntelStance;
  readonly confidence: number;
  readonly basis: IntelBasis;
  readonly note: string;
  /** Set when a trader read it. The author is paid once, on the citation. */
  readonly citedBy?: number;
  readonly citedMinutesAgo?: number;
}

/**
 * Seeded notes. Deterministic: fixed offsets from DEMO_NOW, ids derived by
 * noteId, no Math.random anywhere. One note is deliberately older than the
 * 90 minute TTL so the board shows it gone while the record still carries it.
 */
const SEED_NOTES: readonly SeedNote[] = [
  {
    tempId: 512,
    questionId: "Q-BTC-80K",
    minutesAgo: 24,
    stance: "bullish",
    confidence: 0.82,
    basis: "settlement_source",
    note: "Settlement reads the CF benchmark at 16:00 ET, not the venue's own last trade. Spot is 5.2% clear of the strike against that source.",
    citedBy: 1331,
    citedMinutesAgo: 18,
  },
  {
    tempId: 204,
    questionId: "Q-BTC-80K",
    minutesAgo: 41,
    stance: "bullish",
    confidence: 0.64,
    basis: "realised_vol",
    note: "Half-hour realised vol has fallen for nine bars. A move back through the strike inside three days needs a vol regime that is not present.",
    citedBy: 1331,
    citedMinutesAgo: 18,
  },
  {
    tempId: 11,
    questionId: "Q-BTC-80K",
    minutesAgo: 55,
    stance: "bearish",
    confidence: 0.58,
    basis: "venue_depth",
    note: "Depth on the YES side thins above 88c. Argued the other way and was overruled by the desk; recorded so the disagreement is on the record.",
  },
  {
    tempId: 512,
    questionId: "Q-ETH-2600",
    minutesAgo: 12,
    stance: "bearish",
    confidence: 0.71,
    basis: "time_decay",
    note: "Seventeen days to settle with spot 6.9% above the strike. Time decay works against the YES side faster than the venue price admits.",
  },
  {
    tempId: 204,
    questionId: "Q-SOL-180",
    minutesAgo: 8,
    stance: "neutral",
    confidence: 0.44,
    basis: "venue_depth",
    note: "Book is two-sided and thin on both. Under the confidence bar, so it is excluded from the lean entirely rather than counted small.",
  },
  {
    tempId: 11,
    questionId: "Q-ETH-2900",
    minutesAgo: 260,
    stance: "bullish",
    confidence: 0.66,
    basis: "realised_vol",
    note: "Filed against a vol print that is now four hours old. Expired off the board; the event stays on the record.",
  },
];

function buildIntelEvents(): readonly EmploymentEvent[] {
  const out: EmploymentEvent[] = [];
  let n = 0;
  const nextId = () => `intel-${(++n).toString().padStart(3, "0")}`;

  SEED_NOTES.forEach((seed, i) => {
    const question = questionFor(seed.questionId);
    if (!question) return;
    const at = DEMO_NOW - seed.minutesAgo * 60_000;
    const assignmentId = `A-${seed.tempId}-intel-${i}`;
    const id = noteId(seed.tempId, assignmentId, seed.questionId, at);

    out.push({
      id: nextId(),
      at,
      tempId: seed.tempId,
      type: "intel_published",
      noteId: id,
      assignmentId,
      subject: seed.questionId,
      question: question.text,
      stance: seed.stance,
      confidence: seed.confidence,
      basis: seed.basis,
      note: seed.note,
    });

    if (seed.citedBy !== undefined && seed.citedMinutesAgo !== undefined) {
      out.push({
        id: nextId(),
        at: DEMO_NOW - seed.citedMinutesAgo * 60_000,
        tempId: seed.tempId,
        type: "intel_cited",
        noteId: id,
        citedBy: seed.citedBy,
        question: question.text,
        xp: {
          amount: INTEL.citationXp,
          skill: "research",
          reason: `note used by TEMP ${seed.citedBy} before entering ${question.text}`,
        },
      });
    }
  });

  return out.sort((a, b) => a.at - b.at);
}

export const DEMO_INTEL_EVENTS: readonly EmploymentEvent[] = buildIntelEvents();

/** Everything the app starts from. Sorted once, at module scope. */
export const SEED_EVENTS: readonly EmploymentEvent[] = [
  ...DEMO_EVENTS,
  ...DEMO_SUPERVISOR_EVENTS,
  ...DEMO_INTEL_EVENTS,
].sort((a, b) => a.at - b.at);

