import type { Desk, EmploymentEvent, Ledger, Rank, Skill, DecisionStance } from "./events";

/**
 * Deterministic demo ledger. Same output on every load: the generator is
 * seeded and runs once at module scope. No Math.random, no clock read.
 */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fixed reference instant so the demo record is byte-identical every load. */
export const DEMO_NOW = Date.UTC(2026, 7, 29, 20, 0, 0);
const DAY = 86_400_000;
const HOUR = 3_600_000;

export interface DemoTemp {
  readonly tempId: number;
  readonly name: string;
  readonly desk: Desk;
  readonly startingRank: Rank;
  readonly promotions: readonly Rank[];
  readonly shifts: number;
  readonly unitsPerShift: number;
  readonly decisionsPerShift: number;
  readonly assignments: number;
  readonly seal: {
    readonly coverage: number;
    readonly drawdownRatio: number;
    readonly turnoverRatio: number;
  };
  readonly openShift: boolean;
}

export const DEMO_TEMPS: readonly DemoTemp[] = [
  {
    tempId: 11,
    name: "Intake clerk",
    desk: "research",
    startingRank: "intern",
    promotions: [],
    shifts: 4,
    unitsPerShift: 2,
    decisionsPerShift: 2,
    assignments: 0,
    seal: { coverage: 0.7, drawdownRatio: 0.3, turnoverRatio: 0.2 },
    openShift: true,
  },
  {
    tempId: 204,
    name: "Vol desk junior",
    desk: "research",
    startingRank: "analyst",
    promotions: ["analyst"],
    shifts: 6,
    unitsPerShift: 3,
    decisionsPerShift: 3,
    assignments: 1,
    seal: { coverage: 0.78, drawdownRatio: 0.44, turnoverRatio: 0.35 },
    openShift: false,
  },
  {
    tempId: 512,
    name: "Crypto settlements",
    desk: "research",
    startingRank: "analyst",
    promotions: ["analyst"],
    shifts: 9,
    unitsPerShift: 5,
    decisionsPerShift: 4,
    assignments: 3,
    seal: { coverage: 0.94, drawdownRatio: 0.52, turnoverRatio: 0.61 },
    openShift: true,
  },
  {
    tempId: 777,
    name: "Paper book",
    desk: "paper",
    startingRank: "junior_trader",
    promotions: ["analyst", "junior_trader"],
    shifts: 7,
    unitsPerShift: 4,
    decisionsPerShift: 4,
    assignments: 2,
    seal: { coverage: 0.82, drawdownRatio: 0.6, turnoverRatio: 0.48 },
    openShift: true,
  },
  {
    tempId: 1024,
    name: "Copilot desk",
    desk: "copilot",
    startingRank: "trader",
    promotions: ["analyst", "junior_trader", "trader"],
    shifts: 8,
    unitsPerShift: 4,
    decisionsPerShift: 5,
    assignments: 3,
    seal: { coverage: 0.88, drawdownRatio: 0.71, turnoverRatio: 0.66 },
    openShift: false,
  },
  {
    tempId: 1331,
    name: "Standing mandate",
    desk: "floor",
    startingRank: "senior_trader",
    promotions: ["analyst", "junior_trader", "trader", "senior_trader"],
    shifts: 10,
    unitsPerShift: 5,
    decisionsPerShift: 6,
    assignments: 4,
    seal: { coverage: 0.9, drawdownRatio: 0.78, turnoverRatio: 0.72 },
    openShift: true,
  },
];

const MARKETS = [
  "BTC above $80,000 on Friday",
  "ETH above $3,200 on Friday",
  "BTC above $92,500 by 31 Oct",
  "SOL above $180 on Friday",
  "ETH below $2,600 by 15 Sep",
  "BTC daily range above 4% today",
];

const WORK_SUMMARIES = [
  "repriced weekly BTC strike from spot and 24h realised vol",
  "rebuilt realised vol window, 30m bars, 7 day lookback",
  "reconciled venue book depth against last mark",
  "recalibrated edge floor from closed positions",
  "wrote settlement-source note for the crypto question set",
  "checked time-to-expiry decay against the venue curve",
];

const SKILLS: readonly Skill[] = ["pricing", "risk", "execution", "research"];

function makeLedger(temp: DemoTemp): Ledger {
  const rnd = mulberry32(temp.tempId * 7919);
  const events: EmploymentEvent[] = [];
  let seq = 0;
  const id = () => `${temp.tempId}-${(seq++).toString().padStart(4, "0")}`;

  // Promotions land first so the fold sees the rung before the work.
  temp.promotions.forEach((to, index) => {
    const from = index === 0 ? "intern" : temp.promotions[index - 1]!;
    events.push({
      id: id(),
      at: DEMO_NOW - (14 - index) * DAY,
      tempId: temp.tempId,
      type: "promotion_granted",
      from,
      to,
      evidence: [`A-${temp.tempId}-${index}`],
    });
  });

  for (let s = 0; s < temp.shifts; s++) {
    const dayOffset = temp.shifts - s;
    const start = DEMO_NOW - dayOffset * DAY + Math.floor(rnd() * 4) * HOUR;
    const shiftId = `S-${temp.tempId}-${s}`;
    events.push({
      id: id(),
      at: start,
      tempId: temp.tempId,
      type: "clock_in",
      desk: temp.desk,
      shiftId,
    });

    let cursor = start;
    for (let u = 0; u < temp.unitsPerShift; u++) {
      cursor += 20 * 60_000 + Math.floor(rnd() * 25) * 60_000;
      const skill = SKILLS[Math.floor(rnd() * SKILLS.length)]!;
      events.push({
        id: id(),
        at: cursor,
        tempId: temp.tempId,
        type: "work_unit",
        desk: temp.desk,
        summary: WORK_SUMMARIES[Math.floor(rnd() * WORK_SUMMARIES.length)]!,
        xp: { amount: 6 + Math.floor(rnd() * 5), reason: "unit of work completed", skill },
      });
    }

    for (let d = 0; d < temp.decisionsPerShift; d++) {
      cursor += 15 * 60_000 + Math.floor(rnd() * 30) * 60_000;
      const market = MARKETS[Math.floor(rnd() * MARKETS.length)]!;
      const venueCents = 20 + Math.floor(rnd() * 60);
      const edgeFloorPoints = 6;
      const delta = Math.round((rnd() * 20 - 8) * 10) / 10;
      const modelCents = Math.max(1, Math.min(99, Math.round((venueCents + delta) * 10) / 10));
      const edgePoints = Math.round((modelCents - venueCents) * 10) / 10;
      const stands = Math.abs(edgePoints) < edgeFloorPoints;
      const stance: DecisionStance = stands ? "stand_aside" : edgePoints > 0 ? "buy_yes" : "buy_no";
      events.push({
        id: id(),
        at: cursor,
        tempId: temp.tempId,
        type: "decision",
        desk: temp.desk,
        market,
        stance,
        venueCents,
        modelCents,
        edgePoints,
        edgeFloorPoints,
        rationale: stands
          ? `edge ${Math.abs(edgePoints).toFixed(1)}pt under the ${edgeFloorPoints}pt floor, stood aside`
          : `model ${modelCents.toFixed(1)}c against venue ${venueCents}c, edge ${Math.abs(edgePoints).toFixed(1)}pt`,
        xp: {
          amount: stands ? 4 : 9,
          reason: stands ? "stand-aside recorded with a reason" : "decision recorded with a price",
          skill: stands ? "risk" : "pricing",
        },
      });
    }

    if (!(temp.openShift && s === temp.shifts - 1)) {
      cursor += 30 * 60_000;
      events.push({
        id: id(),
        at: cursor,
        tempId: temp.tempId,
        type: "clock_out",
        desk: temp.desk,
        shiftId,
      });
    }
  }

  for (let a = 0; a < temp.assignments; a++) {
    const required = 12;
    events.push({
      id: id(),
      at: DEMO_NOW - (temp.assignments - a) * DAY - 2 * HOUR,
      tempId: temp.tempId,
      type: "assignment_sealed",
      assignmentId: `A-${temp.tempId}-${a}`,
      desk: temp.desk,
      title: `Weekly crypto question set, block ${a + 1}`,
      decisionsRequired: required,
      decisionsRecorded: Math.round(required * temp.seal.coverage),
      peakDrawdownBps: Math.round(400 * temp.seal.drawdownRatio),
      mandateDrawdownBps: 400,
      turnoverTurns: Math.round(30 * temp.seal.turnoverRatio) / 10,
      mandateTurnoverTurns: 3,
      xp: {
        amount: 120,
        reason: "assignment sealed with evidence",
        skill: "execution",
      },
    });
  }

  // Money. Separate variant, never read by the career fold.
  const positions = 2 + Math.floor(rnd() * 2);
  for (let p = 0; p < positions; p++) {
    const shares = 40 + Math.floor(rnd() * 160);
    const costCents = 25 + Math.floor(rnd() * 50);
    const unpriced = p === positions - 1 && temp.tempId % 3 === 0;
    events.push({
      id: id(),
      at: DEMO_NOW - (p + 1) * HOUR,
      tempId: temp.tempId,
      type: "financial_result",
      positionId: `P-${temp.tempId}-${p}`,
      market: MARKETS[Math.floor(rnd() * MARKETS.length)]!,
      outcome: rnd() > 0.5 ? "yes" : "no",
      shares,
      costCents,
      markCents: unpriced
        ? null
        : Math.max(1, Math.min(99, costCents + Math.floor(rnd() * 24) - 10)),
      settled: false,
    });
  }

  // Closed book. These are what the agent calibrates its edge floor from.
  // One per TEMP settles with no usable price: excluded, never booked as zero.
  const closedCount = 3;
  for (let c = 0; c < closedCount; c++) {
    const shares = 50 + Math.floor(rnd() * 120);
    const costCents = 30 + Math.floor(rnd() * 40);
    const won = (temp.tempId + c) % 3 !== 0;
    const noPrice = c === closedCount - 1 && temp.tempId % 4 === 0;
    events.push({
      id: id(),
      at: DEMO_NOW - (c + 2) * DAY,
      tempId: temp.tempId,
      type: "financial_result",
      positionId: `C-${temp.tempId}-${c}`,
      market: MARKETS[(temp.tempId + c) % MARKETS.length]!,
      outcome: c % 2 === 0 ? "yes" : "no",
      shares,
      costCents,
      markCents: noPrice ? null : won ? 100 : 0,
      settled: true,
    });
  }

  return { tempId: temp.tempId, events: events.sort((a, b) => a.at - b.at) };
}

export const DEMO_LEDGERS: readonly Ledger[] = DEMO_TEMPS.map(makeLedger);

export const DEMO_EVENTS: readonly EmploymentEvent[] = DEMO_LEDGERS.flatMap((l) => l.events).sort(
  (a, b) => a.at - b.at,
);

const PORTRAIT_CID = "QmWBXjZZViatftvLTfn9UpkFzS2Mpvnxmop2vFPpeAByUM";

/**
 * Ordered gateways. The component falls to the next one on error or timeout.
 * Cloudflare's public gateway was retired and refuses the connection on every
 * request, so it is not in this list: sitting second it burned the full
 * timeout against a host that can never answer.
 */
export const PORTRAIT_GATEWAYS: readonly string[] = [
  "https://dweb.link/ipfs/",
  "https://nftstorage.link/ipfs/",
  "https://ipfs.io/ipfs/",
];

export function portraitUrls(tokenId: number): readonly string[] {
  return PORTRAIT_GATEWAYS.map((base) => `${base}${PORTRAIT_CID}/${tokenId}`);
}

export function padTokenId(tokenId: number): string {
  return `#${tokenId.toString().padStart(4, "0")}`;
}
