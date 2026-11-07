/**
 * Per-agent schedule decision. Pure. Not wired to the production scheduler:
 * the live schedule is still one row per holder. This module is the rule a
 * later worker can call without guessing.
 */

export interface AgentSchedule {
  readonly enabled: boolean;
  /** Seconds between runs. 15 through 86400. */
  readonly intervalSec: number;
  /** Inclusive start hour, exclusive end hour, 0–23. Null = all day. Wraps when start > end. */
  readonly activeHours: { readonly start: number; readonly end: number } | null;
  /** 0 = Sunday … 6 = Saturday. Null = every day. */
  readonly activeDays: readonly number[] | null;
}

export type DueReason = "paused" | "off_day" | "off_hours" | "not_yet" | "due";

export interface DueDecision {
  readonly due: boolean;
  readonly reason: DueReason;
}

export function defaultAgentSchedule(intervalSec = 120): AgentSchedule {
  return {
    enabled: true,
    intervalSec: clampInterval(intervalSec),
    activeHours: null,
    activeDays: null,
  };
}

export function clampInterval(seconds: number): number {
  if (!Number.isFinite(seconds)) return 120;
  return Math.min(86400, Math.max(15, Math.round(seconds)));
}

export function scheduleProblem(s: AgentSchedule): string | null {
  if (s.intervalSec < 15 || s.intervalSec > 86400)
    return "Interval must be between 15 seconds and 1 day.";
  if (s.activeHours) {
    const { start, end } = s.activeHours;
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < 0 ||
      start > 23 ||
      end < 0 ||
      end > 23 ||
      start === end
    ) {
      return "Active hours must be two different hours from 0 to 23.";
    }
  }
  if (s.activeDays) {
    if (s.activeDays.length === 0) return "Pick at least one day, or leave days unset.";
    if (s.activeDays.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
      return "Days are 0 (Sunday) through 6 (Saturday).";
  }
  return null;
}

function inHours(hour: number, hours: { start: number; end: number }): boolean {
  if (hours.start < hours.end) return hour >= hours.start && hour < hours.end;
  return hour >= hours.start || hour < hours.end;
}

/** `now` and `lastRunAt` are epoch milliseconds. `hour` and `weekday` are in the schedule's timezone, supplied by the caller. */
export function dueDecision(args: {
  readonly schedule: AgentSchedule;
  readonly lastRunAt: number | null;
  readonly now: number;
  readonly hour: number;
  readonly weekday: number;
}): DueDecision {
  const s = args.schedule;
  if (!s.enabled) return { due: false, reason: "paused" };
  if (s.activeDays && !s.activeDays.includes(args.weekday))
    return { due: false, reason: "off_day" };
  if (s.activeHours && !inHours(args.hour, s.activeHours))
    return { due: false, reason: "off_hours" };
  if (args.lastRunAt !== null && args.now - args.lastRunAt < s.intervalSec * 1000)
    return { due: false, reason: "not_yet" };
  return { due: true, reason: "due" };
}
