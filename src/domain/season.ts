import type { EmploymentEvent, Ledger } from "./events";

/**
 * Seasons. A season is a window over the ledger, not a new kind of record.
 * Nothing is stored to run one: standings are folded from the same events the
 * career fold reads, filtered to [start, end). A past season therefore
 * recomputes exactly as it stood, and a board can never disagree with an
 * Employment Record.
 *
 * Pure. No clock is read here; callers pass nowMs.
 */

export type Cadence = "weekly" | "monthly";

export interface Season {
  readonly cadence: Cadence;
  /** Inclusive, epoch ms. */
  readonly start: number;
  /** Exclusive, epoch ms. */
  readonly end: number;
  /** "Week of 24 Aug" | "August 2026" */
  readonly label: string;
}

export interface Standing {
  readonly tempId: number;
  /** The only thing that decides placing. Never awarded for profit. */
  readonly xp: number;
  readonly assignmentsSealed: number;
  readonly assignmentsPassed: number;
  readonly riskBreaches: number;
  /** Mean decisionsRecorded/decisionsRequired, null when none in the window. */
  readonly coverage: number | null;
  /** Shown, never scored. Null when nothing in the window has a usable price. */
  readonly pnlCents: number | null;
  readonly hoursWorked: number;
  /** True when a shift is still open at the window edge. */
  readonly hoursStillRunning: boolean;
  readonly cleanStreak: number;
}

const DAY = 86_400_000;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function weekStart(nowMs: number): number {
  const d = new Date(nowMs);
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  // getUTCDay: 0 = Sunday. Weeks open Monday 00:00 UTC.
  const shift = (new Date(midnight).getUTCDay() + 6) % 7;
  return midnight - shift * DAY;
}

function weeklyLabel(start: number): string {
  const d = new Date(start);
  return `Week of ${d.getUTCDate()} ${SHORT_MONTHS[d.getUTCMonth()]!}`;
}

function monthlyLabel(start: number): string {
  const d = new Date(start);
  return `${MONTHS[d.getUTCMonth()]!} ${d.getUTCFullYear()}`;
}

export function seasonFor(cadence: Cadence, nowMs: number): Season {
  if (cadence === "weekly") {
    const start = weekStart(nowMs);
    return { cadence, start, end: start + 7 * DAY, label: weeklyLabel(start) };
  }
  const d = new Date(nowMs);
  const start = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  const end = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
  return { cadence, start, end, label: monthlyLabel(start) };
}

export function previousSeason(cadence: Cadence, nowMs: number): Season {
  const current = seasonFor(cadence, nowMs);
  return seasonFor(cadence, current.start - 1);
}

export function closesIn(season: Season, nowMs: number): number {
  return Math.max(0, season.end - nowMs);
}

interface Accumulator {
  xp: number;
  sealed: number;
  passed: number;
  breaches: number;
  coverageSum: number;
  coverageCount: number;
  pnlCents: number;
  pricedResults: number;
  hoursMs: number;
  running: boolean;
  streak: number;
}

function blank(): Accumulator {
  return {
    xp: 0,
    sealed: 0,
    passed: 0,
    breaches: 0,
    coverageSum: 0,
    coverageCount: 0,
    pnlCents: 0,
    pricedResults: 0,
    hoursMs: 0,
    running: false,
    streak: 0,
  };
}

function inWindow(event: EmploymentEvent, season: Season): boolean {
  return event.at >= season.start && event.at < season.end;
}

/**
 * A sealed assignment passes when it covered its decisions and stayed inside
 * both mandate ceilings. Derived here; the event stores no pass flag.
 */
export function sealedPassed(e: {
  decisionsRecorded: number;
  decisionsRequired: number;
  peakDrawdownBps: number;
  mandateDrawdownBps: number;
  turnoverTurns: number;
  mandateTurnoverTurns: number;
}): boolean {
  return (
    e.decisionsRecorded >= e.decisionsRequired &&
    e.peakDrawdownBps <= e.mandateDrawdownBps &&
    e.turnoverTurns <= e.mandateTurnoverTurns
  );
}

export function breachedMandate(e: {
  peakDrawdownBps: number;
  mandateDrawdownBps: number;
  turnoverTurns: number;
  mandateTurnoverTurns: number;
}): boolean {
  return e.peakDrawdownBps > e.mandateDrawdownBps || e.turnoverTurns > e.mandateTurnoverTurns;
}

/**
 * Standings for one window. A refused adjudication is never a breach: a
 * refusal is the supervisor working, and scoring it against the TEMP would
 * punish the discipline this board exists to reward.
 */
export function standings(
  ledgers: readonly Ledger[],
  season: Season,
  nowMs: number,
): readonly Standing[] {
  const rows: Standing[] = [];

  for (const ledger of ledgers) {
    const acc = blank();
    const ordered = [...ledger.events].sort((a, b) => a.at - b.at);
    const openShifts = new Map<string, number>();

    for (const event of ordered) {
      if (event.type === "clock_in") {
        openShifts.set(event.shiftId, event.at);
        continue;
      }
      if (event.type === "clock_out") {
        const started = openShifts.get(event.shiftId);
        openShifts.delete(event.shiftId);
        if (started === undefined) continue;
        const from = Math.max(started, season.start);
        const to = Math.min(event.at, season.end);
        if (to > from) acc.hoursMs += to - from;
        continue;
      }

      if (!inWindow(event, season)) continue;

      switch (event.type) {
        case "work_unit":
        case "decision":
        // A cited note is work that moved a trader's decision, so it scores
        // here exactly as foldCareer counts it. `intel_published` pays nothing.
        case "intel_cited":
          acc.xp += event.xp.amount;
          break;

        case "assignment_sealed": {
          acc.xp += event.xp.amount;
          acc.sealed += 1;
          if (sealedPassed(event)) acc.passed += 1;
          if (event.decisionsRequired > 0) {
            acc.coverageSum += event.decisionsRecorded / event.decisionsRequired;
            acc.coverageCount += 1;
          }
          if (breachedMandate(event)) {
            acc.breaches += 1;
            acc.streak = 0;
          } else {
            acc.streak += 1;
          }
          break;
        }
        case "financial_result": {
          if (!event.settled || event.markCents === null || event.mode === "paper") break;
          acc.pnlCents += event.shares * (event.markCents - event.costCents);
          acc.pricedResults += 1;
          break;
        }
        default:
          break;
      }
    }

    // An open shift counts up to the window edge or now, whichever is sooner.
    for (const started of openShifts.values()) {
      const from = Math.max(started, season.start);
      const to = Math.min(season.end, nowMs);
      if (to > from) {
        acc.hoursMs += to - from;
        acc.running = true;
      }
    }

    rows.push({
      tempId: ledger.tempId,
      xp: acc.xp,
      assignmentsSealed: acc.sealed,
      assignmentsPassed: acc.passed,
      riskBreaches: acc.breaches,
      coverage: acc.coverageCount > 0 ? acc.coverageSum / acc.coverageCount : null,
      pnlCents: acc.pricedResults > 0 ? acc.pnlCents : null,
      hoursWorked: acc.hoursMs / 3_600_000,
      hoursStillRunning: acc.running,
      cleanStreak: acc.streak,
    });
  }

  // Work decides placing. Ties break on work done, never on anything
  // financial; the tempId tiebreak keeps the order stable across reloads.
  return rows.sort(
    (a, b) =>
      b.xp - a.xp ||
      b.assignmentsPassed - a.assignmentsPassed ||
      a.riskBreaches - b.riskBreaches ||
      a.tempId - b.tempId,
  );
}

/** The order money would give. Shown beside the real one; it decides nothing. */
export function byProfit(rows: readonly Standing[]): readonly Standing[] {
  return [...rows].sort((a, b) => {
    if (a.pnlCents === null && b.pnlCents === null) return a.tempId - b.tempId;
    if (a.pnlCents === null) return 1;
    if (b.pnlCents === null) return -1;
    return b.pnlCents - a.pnlCents || a.tempId - b.tempId;
  });
}

export interface Movement {
  /** Places gained since the previous season. Negative means places lost. */
  readonly delta: number;
  readonly isNew: boolean;
}

export function movement(
  current: readonly Standing[],
  previous: readonly Standing[],
): Map<number, Movement> {
  const before = new Map<number, number>();
  previous.forEach((row, i) => before.set(row.tempId, i));
  const out = new Map<number, Movement>();
  current.forEach((row, i) => {
    const prior = before.get(row.tempId);
    if (prior === undefined) out.set(row.tempId, { delta: 0, isNew: true });
    else out.set(row.tempId, { delta: prior - i, isNew: false });
  });
  return out;
}

/** XP needed to take the place above. Null for the leader. */
export function gapAbove(rows: readonly Standing[], index: number): number | null {
  if (index <= 0 || index >= rows.length) return null;
  const above = rows[index - 1]!;
  const here = rows[index]!;
  return Math.max(0, above.xp - here.xp);
}
