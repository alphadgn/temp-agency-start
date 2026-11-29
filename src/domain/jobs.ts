import type { Desk, Rank, Skill } from "./events";
import { careerPaperOrderAllowed } from "./career-ladder";
import { analystOrHigher } from "./holder-policy";

const PAPER_PLACING_JOBS = new Set(["J-PAP-01", "J-PAP-02", "J-COP-01", "J-COP-02", "J-FLR-01", "J-FLR-02"]);
export function jobExecutionMode(jobId: string, rank: Rank): "paper" | "live" | null {
  if (PAPER_PLACING_JOBS.has(jobId)) return careerPaperOrderAllowed(rank) ? "paper" : null;
  if (!analystOrHigher(rank)) return null;
  return "live";
}

/**
 * The job board. A job is an assignment a holder can give a TEMP. Static
 * catalogue for now: no I/O, no clock read.
 */
export interface Job {
  readonly jobId: string;
  readonly title: string;
  readonly desk: Desk;
  readonly rankFloor: Rank;
  readonly decisionsRequired: number;
  readonly mandateDrawdownBps: number;
  readonly mandateTurnoverTurns: number;
  readonly xpOnSeal: number;
  readonly xpSkill: Skill;
  readonly brief: string;
}

export const JOBS: readonly Job[] = [
  {
    jobId: "J-RES-01",
    title: "Weekly crypto question set",
    desk: "research",
    rankFloor: "intern",
    decisionsRequired: 12,
    mandateDrawdownBps: 0,
    mandateTurnoverTurns: 0,
    xpOnSeal: 120,
    xpSkill: "research",
    brief:
      "Price every crypto-settled question closing this week from spot, realised volatility and time remaining. Record a decision on each, including the stand-asides.",
  },
  {
    jobId: "J-RES-02",
    title: "Settlement-source review",
    desk: "research",
    rankFloor: "intern",
    decisionsRequired: 6,
    mandateDrawdownBps: 0,
    mandateTurnoverTurns: 0,
    xpOnSeal: 90,
    xpSkill: "research",
    brief:
      "Read the settlement source named in each question and write down what it actually resolves against. Flag any question whose source is ambiguous.",
  },
  {
    jobId: "J-RES-03",
    title: "Volatility recalibration",
    desk: "research",
    rankFloor: "analyst",
    decisionsRequired: 8,
    mandateDrawdownBps: 0,
    mandateTurnoverTurns: 0,
    xpOnSeal: 140,
    xpSkill: "pricing",
    brief:
      "Rebuild the realised volatility window on 30-minute bars over a 7-day lookback and reprice the open question set against it.",
  },
  {
    jobId: "J-PAP-01",
    title: "Research Desk II, weekly rotation",
    desk: "research_ii",
    rankFloor: "junior_trader",
    decisionsRequired: 15,
    mandateDrawdownBps: 300,
    mandateTurnoverTurns: 2,
    xpOnSeal: 180,
    xpSkill: "execution",
    brief:
      "Paper only. Work the week's question set inside the Junior Trader mandate. Nothing is sent to a live venue.",
  },
  {
    jobId: "J-PAP-02",
    title: "Edge floor calibration",
    desk: "research_ii",
    rankFloor: "junior_trader",
    decisionsRequired: 10,
    mandateDrawdownBps: 250,
    mandateTurnoverTurns: 1.5,
    xpOnSeal: 160,
    xpSkill: "risk",
    brief:
      "Recalibrate the edge floor from closed positions. A losing book must demand a bigger edge before acting, never a smaller one.",
  },
  {
    jobId: "J-COP-01",
    title: "Copilot: BTC strike ladder",
    desk: "copilot",
    rankFloor: "junior_trader",
    decisionsRequired: 12,
    mandateDrawdownBps: 400,
    mandateTurnoverTurns: 2,
    xpOnSeal: 220,
    xpSkill: "execution",
    brief:
      "Price the BTC strike ladder and propose orders where the edge clears the floor. Each proposal waits for your signature; the TEMP cannot fill it.",
  },
  {
    jobId: "J-COP-02",
    title: "Copilot: settlement-week roll",
    desk: "copilot",
    rankFloor: "trader",
    decisionsRequired: 9,
    mandateDrawdownBps: 350,
    mandateTurnoverTurns: 1.5,
    xpOnSeal: 200,
    xpSkill: "risk",
    brief:
      "Propose rolls out of questions settling this week into the next expiry where the model still disagrees with the venue.",
  },
  {
    jobId: "J-FLR-01",
    title: "Standing BTC mandate",
    desk: "floor",
    rankFloor: "senior_trader",
    decisionsRequired: 24,
    mandateDrawdownBps: 500,
    mandateTurnoverTurns: 3,
    xpOnSeal: 320,
    xpSkill: "execution",
    brief:
      "Work a standing mandate on BTC-settled questions inside a 500bp drawdown ceiling and 3 turns of turnover. Breaching either ceiling ends the mandate.",
  },
  {
    jobId: "J-FLR-02",
    title: "Standing ETH mandate, tight ceiling",
    desk: "floor",
    rankFloor: "floor_trader",
    decisionsRequired: 18,
    mandateDrawdownBps: 300,
    mandateTurnoverTurns: 2,
    xpOnSeal: 300,
    xpSkill: "risk",
    brief:
      "A narrower mandate on ETH questions: 300bp of drawdown and 2 turns. Written for a floor trader who has already held a wider one.",
  },
  {
    jobId: "J-TRN-01",
    title: "Induction: how a share pays",
    desk: "training",
    rankFloor: "intern",
    decisionsRequired: 0,
    mandateDrawdownBps: 0,
    mandateTurnoverTurns: 0,
    xpOnSeal: 60,
    xpSkill: "research",
    brief:
      "A share pays $1 if the question resolves your way and nothing if it does not. There is no borrowing and no shorting: the other side is buying the opposite outcome.",
  },
];

/** Training modules. XP against a named skill; never a position. */
export interface TrainingModule {
  readonly moduleId: string;
  readonly title: string;
  readonly skill: Skill;
  readonly xp: number;
  readonly minutes: number;
  readonly summary: string;
}

export const TRAINING_MODULES: readonly TrainingModule[] = [
  {
    moduleId: "T-01",
    title: "Reading a question end to end",
    skill: "research",
    xp: 20,
    minutes: 15,
    summary:
      "What the question resolves against, who publishes the source, and what happens at the boundary.",
  },
  {
    moduleId: "T-02",
    title: "Pricing from spot and realised volatility",
    skill: "pricing",
    xp: 35,
    minutes: 30,
    summary:
      "Turn spot, a realised volatility estimate and time remaining into a probability, then into cents.",
  },
  {
    moduleId: "T-03",
    title: "The edge floor and why it moves",
    skill: "risk",
    xp: 30,
    minutes: 25,
    summary:
      "Below roughly 6 points of edge, stand aside. A losing book raises the floor; it never lowers it.",
  },
  {
    moduleId: "T-04",
    title: "Worst case is what it cost",
    skill: "risk",
    xp: 25,
    minutes: 20,
    summary:
      "No leverage and no shorting at this venue. The most a position can lose is exactly the amount paid.",
  },
  {
    moduleId: "T-05",
    title: "Order intent and the Risk Supervisor",
    skill: "execution",
    xp: 40,
    minutes: 35,
    summary:
      "Assessment to typed intent to schema parse to adjudication. There is no route to a fill that skips it.",
  },
  {
    moduleId: "T-06",
    title: "Writing a stand-aside that reads",
    skill: "research",
    xp: 20,
    minutes: 15,
    summary: "A stand-aside is a logged decision. State the price, the model and the gap.",
  },
];
