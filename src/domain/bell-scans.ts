/**
 * Two bell-anchored scans each Eastern calendar day, including weekends and
 * market holidays. London starts 10 minutes before 08:00 Europe/London.
 * New York starts 10 minutes before 09:30 America/New_York. Clock-change
 * weeks keep that 10-minute lead on the session open. Nothing here places an order.
 */

export const BELL_SCAN_LEAD_MINUTES = 10;
export const BELL_LEAD_MS = BELL_SCAN_LEAD_MINUTES * 60 * 1000;
export const BELL_REVIEW_MIN_MS = 3 * 60 * 1000;
export const BELL_REVIEW_MAX_MS = 4 * 60 * 1000;
export const SCANS_ON_WEEKENDS_AND_HOLIDAYS = true;

export type BellSession = "london" | "new_york";
export const BELL_SESSIONS: readonly BellSession[] = ["london", "new_york"];
export const BELL_SESSION_LABEL: Record<BellSession, string> = { london: "London", new_york: "New York" };
export const BELL_SCAN_CADENCE_LABEL =
  `${BELL_SESSIONS.length} daily market scans: ${BELL_SESSIONS.map((session) => BELL_SESSION_LABEL[session]).join(" and ")}.`;

const BELL_OPENS: Record<BellSession, { hour: number; minute: number; timeZone: string }> = {
  london: { hour: 8, minute: 0, timeZone: "Europe/London" },
  new_york: { hour: 9, minute: 30, timeZone: "America/New_York" },
};

/** The session a slot key belongs to, or null for a slot that is not a bell scan. */
export function bellSessionOfSlot(slotKey: string): BellSession | null {
  if (slotKey.startsWith("london@")) return "london";
  if (slotKey.startsWith("new_york@")) return "new_york";
  return null;
}

/** How many reports each session shows on the Think Tank Cycle Reports page. */
export const BELL_REPORTS_SHOWN = 2;

/** One session's most recent reports, newest first; cycles outside the two bell sessions are never included. */
export function latestBellReports<T extends { readonly slotKey: string; readonly scheduledFor: string }>(
  cycles: readonly T[],
  session: BellSession,
  shown: number = BELL_REPORTS_SHOWN,
): T[] {
  return cycles
    .filter((cycle) => bellSessionOfSlot(cycle.slotKey) === session)
    .sort((a, b) => Date.parse(b.scheduledFor) - Date.parse(a.scheduledFor))
    .slice(0, shown);
}

export interface BellScan {
  readonly session: BellSession;
  readonly slotKey: string;
  readonly bellAt: string;
  readonly triggerAt: string;
  readonly leadMinutes: typeof BELL_SCAN_LEAD_MINUTES;
  readonly includesWeekendsAndHolidays: true;
}

interface Ymd {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

function part(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): number {
  return Number(parts.find((item) => item.type === type)?.value);
}

function zonedYmd(ms: number, timeZone: string): Ymd {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms));
  return { year: part(parts, "year"), month: part(parts, "month"), day: part(parts, "day") };
}

function shiftDate(date: Ymd, days: number): Ymd {
  const next = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

/** Wall-clock time in a zone, as UTC. 08:00 and 09:30 sit outside the DST overlap hour. */
export function wallTimeUtc(date: Ymd, hour: number, minute: number, timeZone: string): number {
  const guess = Date.UTC(date.year, date.month - 1, date.day, hour, minute, 0);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(guess));
  const asUtc = Date.UTC(
    part(parts, "year"),
    part(parts, "month") - 1,
    part(parts, "day"),
    part(parts, "hour"),
    part(parts, "minute"),
    part(parts, "second"),
  );
  return guess - (asUtc - guess);
}

function scan(session: BellSession, bellMs: number): BellScan {
  const triggerMs = bellMs - BELL_LEAD_MS;
  const bellAt = new Date(bellMs).toISOString();
  return {
    session,
    slotKey: `${session}@${bellAt}`,
    bellAt,
    triggerAt: new Date(triggerMs).toISOString(),
    leadMinutes: BELL_SCAN_LEAD_MINUTES,
    includesWeekendsAndHolidays: true,
  };
}

/** Both bells for one Eastern calendar date. Weekday is not consulted. */
export function bellsForEasternDate(year: number, month: number, day: number): readonly BellScan[] {
  const date = { year, month, day };
  return BELL_SESSIONS.map((session) => {
    const { hour, minute, timeZone } = BELL_OPENS[session];
    return scan(session, wallTimeUtc(date, hour, minute, timeZone));
  }).sort((a, b) => Date.parse(a.bellAt) - Date.parse(b.bellAt));
}

function candidates(now: number): BellScan[] {
  const eastern = zonedYmd(now, "America/New_York");
  const days = [-1, 0, 1].flatMap((offset) => {
    const date = shiftDate(eastern, offset);
    return bellsForEasternDate(date.year, date.month, date.day);
  });
  return days;
}

/**
 * The scan whose lead has started and whose review window has not ended.
 * A later wake is not this bell. Callers must not open a cycle from a null.
 */
export function dueBellScan(now: number): BellScan | null {
  const scan = activeBellScan(now);
  const trigger = Date.parse(scan.triggerAt);
  const reviewEnds = Date.parse(scan.bellAt) + BELL_REVIEW_MAX_MS;
  if (!Number.isFinite(trigger) || !Number.isFinite(reviewEnds)) return null;
  if (now >= trigger && now < reviewEnds) return scan;
  return null;
}

/** The scan whose 10-minute lead has started and whose next lead has not. */
export function activeBellScan(now: number): BellScan {
  const rows = candidates(now);
  const due = rows
    .filter((row) => Date.parse(row.triggerAt) <= now)
    .sort((a, b) => Date.parse(b.triggerAt) - Date.parse(a.triggerAt));
  return due[0] ?? rows.sort((a, b) => Date.parse(a.triggerAt) - Date.parse(b.triggerAt))[0]!;
}

/**
 * True from the lead through the 4-minute review after the bell.
 * The relay poller yields in this window so it does not fight the scan.
 */
export function relayShouldYieldToScan(now: number): boolean {
  return dueBellScan(now) !== null;
}

export function offeringWindow(session: BellSession, bellAt: string): { readonly start: string; readonly end: string } {
  const bell = new Date(bellAt);
  const eastern = zonedYmd(bell.getTime(), "America/New_York");
  const sameDay = bellsForEasternDate(eastern.year, eastern.month, eastern.day);
  const next = bellsForEasternDate(
    shiftDate(eastern, 1).year,
    shiftDate(eastern, 1).month,
    shiftDate(eastern, 1).day,
  );
  if (session === "london") {
    const ny = sameDay.find((row) => row.session === "new_york")!;
    return { start: bellAt, end: ny.bellAt };
  }
  const tomorrowLondon = next.find((row) => row.session === "london")!;
  return { start: bellAt, end: tomorrowLondon.bellAt };
}

/**
 * Current from the filing instant until the timeframe end. The bell time is
 * the end anchor, not the start, so a filing during the 10-minute lead is current.
 */
export function filedOfferingWindow(
  filedAtIso: string,
  session: BellSession,
  bellAt: string,
): { readonly start: string; readonly end: string } {
  return { start: filedAtIso, end: offeringWindow(session, bellAt).end };
}

export function offeringVisibility(
  now: number,
  window: { readonly start: string; readonly end: string },
): "current" | "archive" {
  const start = Date.parse(window.start);
  const end = Date.parse(window.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || now < start || now >= end) return "archive";
  return "current";
}

/** How long the offering was current, stamped when it leaves the current view. */
export function offeringAgeStamp(offeredAtIso: string, archivedAtIso: string): string | null {
  const start = Date.parse(offeredAtIso);
  const end = Date.parse(archivedAtIso);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const ms = end - start;
  const hours = Math.floor(ms / 3_600_000);
  const minutes = Math.floor((ms % 3_600_000) / 60_000);
  return `${hours}h ${minutes}m`;
}

export function presentOffering(
  row: {
    readonly presentation: "current" | "archive";
    readonly offeredAt: string;
    readonly timeframeEnd: string;
    readonly archivedAt: string | null;
    readonly ageStamp: string | null;
  },
  now: number,
): { readonly presentation: "current" | "archive"; readonly ageStamp: string | null } {
  const end = Date.parse(row.timeframeEnd);
  const expired = !Number.isFinite(end) || now >= end;
  if (row.presentation !== "archive" && !expired) return { presentation: "current", ageStamp: null };
  const archivedAt = row.archivedAt ?? new Date(now).toISOString();
  return { presentation: "archive", ageStamp: row.ageStamp ?? offeringAgeStamp(row.offeredAt, archivedAt) };
}
