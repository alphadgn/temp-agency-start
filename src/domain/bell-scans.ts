/**
 * Two market scans a day, anchored to the London and New York opening bells.
 * Each scan starts 10 minutes before the bell so the pipeline can finish
 * before presentation. The listener wakes two minutes before that start and
 * does not run during the scan. Nothing here places an order.
 */

export const BELL_LEAD_MS = 10 * 60 * 1000;
export const LISTENER_LEAD_MS = 2 * 60 * 1000;
export const REVIEW_WINDOW_MS = 4 * 60 * 1000;

export const LONDON_ZONE = "Europe/London";
export const NEW_YORK_ZONE = "America/New_York";

export type BellId = "london" | "new_york";
export type BellWakeKind = "listener" | "pipeline" | "idle";

export interface BellScan {
  readonly bell: BellId;
  readonly presentationAtMs: number;
  readonly scanStartsAtMs: number;
  readonly listenerWakesAtMs: number;
  readonly presentationAt: string;
  readonly scanStartsAt: string;
  readonly listenerWakesAt: string;
  readonly open: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function parts(timeZone: string, utcMs: number): { year: number; month: number; day: number } {
  const list = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(utcMs));
  const pick = (type: string) => Number(list.find((part) => part.type === type)?.value);
  return { year: pick("year"), month: pick("month"), day: pick("day") };
}

/** Offset of a zone at an instant: local wall clock interpreted as UTC, minus the real UTC. */
export function zoneOffsetMs(timeZone: string, utcMs: number): number {
  const list = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const pick = (type: string) => Number(list.find((part) => part.type === type)?.value);
  const asUtc = Date.UTC(pick("year"), pick("month") - 1, pick("day"), pick("hour"), pick("minute"), pick("second"));
  return asUtc - utcMs;
}

/** A civil date and clock in a zone, as UTC milliseconds. */
export function zonedWallTimeUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const offset = zoneOffsetMs(timeZone, guess);
  let utc = guess - offset;
  const again = zoneOffsetMs(timeZone, utc);
  if (again !== offset) utc = guess - again;
  return utc;
}

function scan(bell: BellId, presentationAtMs: number, now: number): BellScan {
  const scanStartsAtMs = presentationAtMs - BELL_LEAD_MS;
  const listenerWakesAtMs = scanStartsAtMs - LISTENER_LEAD_MS;
  return {
    bell,
    presentationAtMs,
    scanStartsAtMs,
    listenerWakesAtMs,
    presentationAt: new Date(presentationAtMs).toISOString(),
    scanStartsAt: new Date(scanStartsAtMs).toISOString(),
    listenerWakesAt: new Date(listenerWakesAtMs).toISOString(),
    open: now >= scanStartsAtMs && now < presentationAtMs,
  };
}

function addDays(year: number, month: number, day: number, days: number): { year: number; month: number; day: number } {
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * DAY_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
}

/** London 08:00 and New York 09:30 around `now`, including the neighbouring civil dates. */
export function bellScansNear(now: number): readonly BellScan[] {
  const out: BellScan[] = [];
  const seen = new Set<string>();
  for (const delta of [-1, 0, 1]) {
    const london = addDays(parts(LONDON_ZONE, now).year, parts(LONDON_ZONE, now).month, parts(LONDON_ZONE, now).day, delta);
    const ny = addDays(parts(NEW_YORK_ZONE, now).year, parts(NEW_YORK_ZONE, now).month, parts(NEW_YORK_ZONE, now).day, delta);
    const londonOpen = zonedWallTimeUtc(london.year, london.month, london.day, 8, 0, LONDON_ZONE);
    const nyOpen = zonedWallTimeUtc(ny.year, ny.month, ny.day, 9, 30, NEW_YORK_ZONE);
    for (const item of [scan("london", londonOpen, now), scan("new_york", nyOpen, now)]) {
      if (seen.has(item.presentationAt + item.bell)) continue;
      seen.add(item.presentationAt + item.bell);
      out.push(item);
    }
  }
  return out.sort((a, b) => a.presentationAtMs - b.presentationAtMs);
}

export function bellWakeKind(now: number): BellWakeKind {
  const scans = bellScansNear(now);
  if (scans.some((item) => item.open)) return "pipeline";
  if (scans.some((item) => now >= item.listenerWakesAtMs && now < item.scanStartsAtMs)) return "listener";
  return "idle";
}

/** The scan whose pipeline is open, otherwise the next scan. `open` is true only inside the 10 minutes before the bell. */
export function activeBellScan(now: number): BellScan {
  const scans = bellScansNear(now);
  const running = scans.find((item) => item.open);
  if (running) return running;
  const upcoming = scans.find((item) => item.scanStartsAtMs > now);
  if (upcoming) return upcoming;
  return scans[scans.length - 1]!;
}

/** Eastern clock of an instant, used to show that a normal London bell is 3:00am Eastern. */
export function easternClock(utcMs: number): { hour: number; minute: number } {
  const list = new Intl.DateTimeFormat("en-US", {
    timeZone: NEW_YORK_ZONE,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(utcMs));
  const pick = (type: string) => Number(list.find((part) => part.type === type)?.value);
  return { hour: pick("hour"), minute: pick("minute") };
}
