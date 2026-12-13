/**
 * Two market scans a day, anchored to the London and New York opens.
 * Every calendar day, including weekends and market holidays. The traded
 * markets run 24/7. Nothing here places an order.
 *
 * London opens at 08:00 Europe/London. The scan starts 10 minutes before
 * that instant, which is 2:50am America/New_York except on the weeks when
 * the UK and US clocks disagree. Those weeks still start 10 minutes before
 * the London open. New York is 9:20am America/New_York for a 9:30am bell.
 */

export const LONDON_ZONE = "Europe/London";
export const NEW_YORK_ZONE = "America/New_York";
export const SCAN_LEAD_MS = 10 * 60 * 1000;
export const LISTENER_LEAD_MS = 5 * 60 * 1000;

export type BellSessionId = "london" | "new_york";

export interface BellSession {
  readonly id: BellSessionId;
  readonly slotKey: string;
  readonly scanStartMs: number;
  readonly bellMs: number;
  readonly listenerWakeMs: number;
}

interface Civil {
  readonly y: number;
  readonly m: number;
  readonly d: number;
  readonly hh: number;
  readonly mm: number;
}

function civil(ms: number, timeZone: string): Civil {
  const bag: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(ms))) {
    if (part.type !== "literal") bag[part.type] = part.value;
  }
  let hh = Number(bag["hour"]);
  let d = Number(bag["day"]);
  let m = Number(bag["month"]);
  let y = Number(bag["year"]);
  if (hh === 24) {
    hh = 0;
    const next = new Date(Date.UTC(y, m - 1, d + 1));
    y = next.getUTCFullYear();
    m = next.getUTCMonth() + 1;
    d = next.getUTCDate();
  }
  return { y, m, d, hh, mm: Number(bag["minute"]) };
}

function shiftDay(day: Pick<Civil, "y" | "m" | "d">, days: number): Pick<Civil, "y" | "m" | "d"> {
  const next = new Date(Date.UTC(day.y, day.m - 1, day.d + days));
  return { y: next.getUTCFullYear(), m: next.getUTCMonth() + 1, d: next.getUTCDate() };
}

/** UTC millis of a civil time in `timeZone`. 08:00 and 09:30 are unambiguous on clock-change days. */
export function utcFromZoned(y: number, m: number, d: number, hh: number, mm: number, timeZone: string): number {
  let utc = Date.UTC(y, m - 1, d, hh, mm, 0);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const got = civil(utc, timeZone);
    const delta = Date.UTC(y, m - 1, d, hh, mm) - Date.UTC(got.y, got.m - 1, got.d, got.hh, got.mm);
    if (delta === 0) return utc;
    utc += delta;
  }
  return utc;
}

function dayKey(day: Pick<Civil, "y" | "m" | "d">): string {
  return `${day.y}-${String(day.m).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;
}

function londonSession(day: Pick<Civil, "y" | "m" | "d">): BellSession {
  const bellMs = utcFromZoned(day.y, day.m, day.d, 8, 0, LONDON_ZONE);
  const scanStartMs = bellMs - SCAN_LEAD_MS;
  return {
    id: "london",
    slotKey: `london:${dayKey(day)}`,
    scanStartMs,
    bellMs,
    listenerWakeMs: scanStartMs - LISTENER_LEAD_MS,
  };
}

function newYorkSession(day: Pick<Civil, "y" | "m" | "d">): BellSession {
  const bellMs = utcFromZoned(day.y, day.m, day.d, 9, 30, NEW_YORK_ZONE);
  const scanStartMs = bellMs - SCAN_LEAD_MS;
  return {
    id: "new_york",
    slotKey: `new_york:${dayKey(day)}`,
    scanStartMs,
    bellMs,
    listenerWakeMs: scanStartMs - LISTENER_LEAD_MS,
  };
}

/** Yesterday, today and tomorrow in both zones, so a window that crosses UTC midnight is still found. */
export function sessionsNear(now: number): readonly BellSession[] {
  const ny = civil(now, NEW_YORK_ZONE);
  const london = civil(now, LONDON_ZONE);
  const sessions: BellSession[] = [];
  for (const delta of [-1, 0, 1]) {
    sessions.push(londonSession(shiftDay(london, delta)));
    sessions.push(newYorkSession(shiftDay(ny, delta)));
  }
  return sessions;
}

export function activeScan(now: number): BellSession | null {
  return sessionsNear(now).find((session) => now >= session.scanStartMs && now < session.bellMs) ?? null;
}

/** Five minutes before scan start, ending when the scan starts. Never overlaps the scan. */
export function listenerWakeSession(now: number): BellSession | null {
  return sessionsNear(now).find((session) => now >= session.listenerWakeMs && now < session.scanStartMs) ?? null;
}

export function scanInProgress(now: number): boolean {
  return activeScan(now) !== null;
}

/** The bell after the scan in progress, which is when the current offering leaves the front view. */
export function offeringUntil(now: number): number {
  const active = activeScan(now);
  const after = active ? active.bellMs : now;
  const upcoming = sessionsNear(Math.max(now, after))
    .map((session) => session.bellMs)
    .filter((bell) => bell > after)
    .sort((a, b) => a - b);
  return upcoming[0] ?? after + 6 * 60 * 60 * 1000;
}

export function nextScan(now: number): BellSession {
  const upcoming = sessionsNear(now)
    .filter((session) => session.scanStartMs > now)
    .sort((a, b) => a.scanStartMs - b.scanStartMs);
  const next = upcoming[0];
  if (next) return next;
  const later = civil(now + 36 * 60 * 60 * 1000, NEW_YORK_ZONE);
  return newYorkSession(later);
}

export function easternClock(ms: number): string {
  const clock = civil(ms, NEW_YORK_ZONE);
  return `${String(clock.hh).padStart(2, "0")}:${String(clock.mm).padStart(2, "0")}`;
}
