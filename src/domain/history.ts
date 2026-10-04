import type { EmploymentEvent, Ledger } from "./events";
import { breachedMandate, sealedPassed } from "./season";

/**
 * The history behind the roll-up. The same events folded a second time,
 * keeping the running total at every point rather than only at the end.
 *
 * Two rules carry over from the ledger layer:
 *
 * 1. Nothing is invented between the marks. A point exists where an event
 *    moved a total and nowhere else. There is no resampling onto a fixed
 *    interval, because a drawn line is a claim.
 * 2. Unpriced results are skipped and counted, never zeroed. A financial
 *    result with no usable mark does not move netPnlCents.
 *
 * Pure. No clock read.
 */

export interface HistoryPoint {
  readonly atMs: number;
  readonly xp: number;
  readonly unitsOfWork: number;
  readonly sealed: number;
  readonly passed: number;
  readonly breaches: number;
  readonly workedSecs: number;
  readonly netPnlCents: number;
}

export interface TempHistory {
  readonly tempId: number;
  readonly name: string;
  readonly points: readonly HistoryPoint[];
}

export interface History {
  readonly series: readonly TempHistory[];
  /** Financial results left out because no price was usable. */
  readonly skippedResults: number;
}

export type SeriesKey = keyof Omit<HistoryPoint, "atMs">;

interface Running {
  xp: number;
  unitsOfWork: number;
  sealed: number;
  passed: number;
  breaches: number;
  workedSecs: number;
  netPnlCents: number;
}

function moved(event: EmploymentEvent, run: Running, openShifts: Map<string, number>): boolean {
  switch (event.type) {
    case "work_unit":
      run.xp += event.xp.amount;
      run.unitsOfWork += 1;
      return true;
    case "decision":
      run.xp += event.xp.amount;
      return true;
    // Same award foldCareer and standings make: a cited note, never a filed one.
    case "intel_cited":
      run.xp += event.xp.amount;
      return true;

    case "assignment_sealed":
      run.xp += event.xp.amount;
      run.sealed += 1;
      if (sealedPassed(event)) run.passed += 1;
      if (breachedMandate(event)) run.breaches += 1;
      return true;
    case "clock_in":
      openShifts.set(event.shiftId, event.at);
      return false;
    case "clock_out": {
      const started = openShifts.get(event.shiftId);
      openShifts.delete(event.shiftId);
      if (started === undefined) return false;
      run.workedSecs += Math.max(0, Math.round((event.at - started) / 1000));
      return true;
    }
    case "financial_result": {
      if (!event.settled || event.mode === "paper") return false;
      // Unpriced: skipped and counted by the caller, never booked as zero.
      if (event.markCents === null) return false;
      run.netPnlCents += event.shares * (event.markCents - event.costCents);
      return true;
    }
    default:
      return false;
  }
}

export function historySeries(
  staff: readonly { tempId: number; name: string }[],
  ledgers: readonly Ledger[],
): History {
  const byId = new Map(ledgers.map((l) => [l.tempId, l]));
  let skippedResults = 0;
  const series: TempHistory[] = [];

  for (const member of staff) {
    const events = [...(byId.get(member.tempId)?.events ?? [])].sort((a, b) => a.at - b.at);
    const run: Running = {
      xp: 0,
      unitsOfWork: 0,
      sealed: 0,
      passed: 0,
      breaches: 0,
      workedSecs: 0,
      netPnlCents: 0,
    };
    const openShifts = new Map<string, number>();
    const points: HistoryPoint[] = [];

    let i = 0;
    while (i < events.length) {
      const atMs = events[i]!.at;
      let anyMoved = false;
      // Several events can share a timestamp. One mark per instant, carrying
      // the state after all of them.
      while (i < events.length && events[i]!.at === atMs) {
        const event = events[i]!;
        if (event.type === "financial_result" && event.settled && event.markCents === null) {
          skippedResults += 1;
        }
        if (moved(event, run, openShifts)) anyMoved = true;
        i += 1;
      }
      if (anyMoved) points.push({ atMs, ...run });
    }

    series.push({ tempId: member.tempId, name: member.name, points });
  }

  return { series, skippedResults };
}

/** Sum every TEMP's series into one book-wide series, one mark per instant. */
export function combinedSeries(history: History): readonly HistoryPoint[] {
  const stamps = [...new Set(history.series.flatMap((s) => s.points.map((p) => p.atMs)))].sort(
    (a, b) => a - b,
  );
  const cursors = history.series.map(() => -1);

  return stamps.map((atMs) => {
    const total: Running = {
      xp: 0,
      unitsOfWork: 0,
      sealed: 0,
      passed: 0,
      breaches: 0,
      workedSecs: 0,
      netPnlCents: 0,
    };
    history.series.forEach((s, idx) => {
      let c = cursors[idx]!;
      while (c + 1 < s.points.length && s.points[c + 1]!.atMs <= atMs) c += 1;
      cursors[idx] = c;
      const p = c >= 0 ? s.points[c]! : null;
      if (!p) return;
      total.xp += p.xp;
      total.unitsOfWork += p.unitsOfWork;
      total.sealed += p.sealed;
      total.passed += p.passed;
      total.breaches += p.breaches;
      total.workedSecs += p.workedSecs;
      total.netPnlCents += p.netPnlCents;
    });
    return { atMs, ...total };
  });
}
