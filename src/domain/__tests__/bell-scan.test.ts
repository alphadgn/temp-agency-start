import { describe, expect, it } from "vitest";

import { activeScan, easternClock, listenerWakeSession, scanInProgress, sessionsNear } from "@/domain/bell-scan";

describe("bell-anchored scans", () => {
  it("starts the London scan at 2:50am Eastern and the New York scan at 9:20am Eastern in winter", () => {
    const londonStart = Date.parse("2026-01-15T07:50:00.000Z");
    const london = activeScan(londonStart);
    expect(london?.id).toBe("london");
    expect(london?.slotKey).toBe("london:2026-01-15");
    expect(easternClock(londonStart)).toBe("02:50");
    expect(easternClock(london!.bellMs)).toBe("03:00");
    expect(activeScan(london!.bellMs)).toBeNull();

    const nyStart = Date.parse("2026-01-15T14:20:00.000Z");
    const ny = activeScan(nyStart);
    expect(ny?.id).toBe("new_york");
    expect(ny?.slotKey).toBe("new_york:2026-01-15");
    expect(easternClock(nyStart)).toBe("09:20");
    expect(easternClock(ny!.bellMs)).toBe("09:30");
  });

  it("keeps 2:50am and 9:20am Eastern while both regions are on daylight saving time", () => {
    const londonStart = Date.parse("2026-07-15T06:50:00.000Z");
    expect(activeScan(londonStart)?.id).toBe("london");
    expect(easternClock(londonStart)).toBe("02:50");
    const nyStart = Date.parse("2026-07-15T13:20:00.000Z");
    expect(activeScan(nyStart)?.id).toBe("new_york");
    expect(easternClock(nyStart)).toBe("09:20");
  });

  it("starts 10 minutes before the London open during a clock-change week", () => {
    const start = Date.parse("2026-10-28T07:50:00.000Z");
    const london = activeScan(start);
    expect(london?.id).toBe("london");
    expect(london?.slotKey).toBe("london:2026-10-28");
    expect(easternClock(start)).toBe("03:50");
    expect(easternClock(london!.bellMs)).toBe("04:00");
    expect(london!.bellMs - london!.scanStartMs).toBe(10 * 60 * 1000);
  });

  it("runs on weekends and on a market holiday", () => {
    expect(activeScan(Date.parse("2026-01-17T07:50:00.000Z"))?.id).toBe("london");
    expect(activeScan(Date.parse("2026-01-17T14:20:00.000Z"))?.id).toBe("new_york");
    expect(activeScan(Date.parse("2026-12-25T07:50:00.000Z"))?.slotKey).toBe("london:2026-12-25");
    expect(activeScan(Date.parse("2026-12-25T14:20:00.000Z"))?.slotKey).toBe("new_york:2026-12-25");
  });

  it("wakes the listener before the scan and never during it", () => {
    const wake = Date.parse("2026-01-15T07:45:00.000Z");
    expect(listenerWakeSession(wake)?.id).toBe("london");
    expect(scanInProgress(wake)).toBe(false);
    const scanning = Date.parse("2026-01-15T07:50:00.000Z");
    expect(listenerWakeSession(scanning)).toBeNull();
    expect(scanInProgress(scanning)).toBe(true);
    const quiet = Date.parse("2026-01-15T12:00:00.000Z");
    expect(listenerWakeSession(quiet)).toBeNull();
    expect(activeScan(quiet)).toBeNull();
    expect(sessionsNear(quiet).some((session) => session.id === "london")).toBe(true);
  });
});
