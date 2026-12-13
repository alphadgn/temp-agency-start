/**
 * Two market scans a day, anchored to the London and New York opening bells.
 * The scan starts 10 minutes before the bell. The listener wakes earlier and
 * stops before the scan starts. Nothing here places an order.
 */

export const BELL_LEAD_MS = 10 * 60 * 1000;
export const LISTENER_LEAD_MS = 20 * 60 * 1000;
export const REVIEW_WINDOW_MS = { min: 3 * 60 * 1000, max: 4 * 60 * 1000 } as const;
/** After the bell, one catch-up may still force a verdict. It is not a new scan. */
export const VERDICT_CATCH_UP_MS = 30 * 60 * 1000;

export type BellId = "london" | "new_york";

export interface BellScan {
  readonly id: BellId;
  readonly bellAt: string;
  readonly scanStartsAt: string;
  readonly presentationAt: string;
  readonly listenerWakeAt: string;
}

const LONDON = "Europe/London";
const NEW_YORK = "America/New_York";

function partMap(date: Date, timeZone: string): Record<string, string> {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(date);
  const out: Record<string, string> = {};
  for (const part of parts) if (part.type !== "literal") out[part.type] = part.value;
  return out;
}

function offsetMs(date: Date, timeZone: string): number {
  const map = partMap(date, timeZone);
  const asUtc = Date.UTC(
    Number(map["year"]),
    Number(map["month"]) - 1,
    Number(map["day"]),
    Number(map["hour"]) % 24,
    Number(map["minute"]),
    Number(map["second"]),
  );
  return asUtc - date.getTime();
}

/** UTC instant of a wall-clock time in a named zone. */
export function zonedToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const adjusted = guess - offsetMs(new Date(guess), timeZone);
  return guess - offsetMs(new Date(adjusted), timeZone);
}

function easternDate(ms: number): { year: number; month: number; day: number } {
  const map = partMap(new Date(ms), NEW_YORK);
  return { year: Number(map["year"]), month: Number(map["month"]), day: Number(map["day"]) };
}

function addDays(date: { year: number; month: number; day: number }, days: number) {
  const utc = Date.UTC(date.year, date.month - 1, date.day + days);
  return { year: new Date(utc).getUTCFullYear(), month: new Date(utc).getUTCMonth() + 1, day: new Date(utc).getUTCDate() };
}

function scan(id: BellId, bellMs: number): BellScan {
  const bellAt = new Date(bellMs).toISOString();
  return {
    id,
    bellAt,
    scanStartsAt: new Date(bellMs - BELL_LEAD_MS).toISOString(),
    presentationAt: bellAt,
    listenerWakeAt: new Date(bellMs - LISTENER_LEAD_MS).toISOString(),
  };
}

/** London 08:00 local and New York 09:30 Eastern, for the Eastern calendar days around `now`. */
export function bellsNear(now: number): BellScan[] {
  const origin = easternDate(now);
  const scans: BellScan[] = [];
  for (let delta = -2; delta <= 2; delta += 1) {
    const day = addDays(origin, delta);
    const london = zonedToUtc(day.year, day.month, day.day, 8, 0, LONDON);
    const ny = zonedToUtc(day.year, day.month, day.day, 9, 30, NEW_YORK);
    scans.push(scan("london", london), scan("new_york", ny));
  }
  const seen = new Set<string>();
  return scans.filter((item) => {
    if (seen.has(item.bellAt)) return false;
    seen.add(item.bellAt);
    return true;
  });
}

/** The scan whose start has passed and whose next start has not. */
export function activeBellScan(now: number): BellScan {
  const scans = bellsNear(now).sort((a, b) => Date.parse(a.scanStartsAt) - Date.parse(b.scanStartsAt));
  let current = scans[0]!;
  for (const item of scans) {
    if (Date.parse(item.scanStartsAt) <= now) current = item;
  }
  return current;
}

export function easternWall(ms: number): string {
  const map = partMap(new Date(ms), NEW_YORK);
  return `${map["year"]}-${map["month"]}-${map["day"]} ${map["hour"]}:${map["minute"]}`;
}

/** True only from scan start until the bell. The pipeline is presented at the bell. */
export function pipelineMayRun(now: number): boolean {
  const scan = activeBellScan(now);
  const start = Date.parse(scan.scanStartsAt);
  const bell = Date.parse(scan.bellAt);
  return now >= start && now < bell;
}

/**
 * True only in the ten minutes before scan start. The listener is idle during
 * the scan, so the two never run together.
 */
export function listenerMayWake(now: number): boolean {
  const upcoming = bellsNear(now).find((item) => {
    const wake = Date.parse(item.listenerWakeAt);
    const start = Date.parse(item.scanStartsAt);
    return now >= wake && now < start;
  });
  return upcoming !== undefined;
}

/** A missed bell still owes one forced verdict. This window does not open the listener. */
export function verdictCatchUpDue(now: number): boolean {
  const scan = activeBellScan(now);
  const bell = Date.parse(scan.bellAt);
  return now >= bell && now < bell + VERDICT_CATCH_UP_MS;
}

export function reviewFitsBeforeBell(): boolean {
  return REVIEW_WINDOW_MS.max <= BELL_LEAD_MS && REVIEW_WINDOW_MS.min >= 3 * 60 * 1000;
}
