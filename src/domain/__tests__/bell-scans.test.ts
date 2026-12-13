import { describe, expect, it } from "vitest";

import { activeBellScan, bellWakeKind, easternClock } from "@/domain/bell-scans";

describe("bell-anchored scans", () => {
  it("starts 10 minutes before 3:00am Eastern in winter and summer", () => {
    const winter = activeBellScan(Date.parse("2026-01-15T07:50:00.000Z"));
    expect(winter.bell).toBe("london");
    expect(winter.open).toBe(true);
    expect(easternClock(winter.presentationAtMs)).toEqual({ hour: 3, minute: 0 });
    expect(easternClock(winter.scanStartsAtMs)).toEqual({ hour: 2, minute: 50 });
    const summer = activeBellScan(Date.parse("2026-07-15T06:50:00.000Z"));
    expect(summer.bell).toBe("london");
    expect(easternClock(summer.presentationAtMs)).toEqual({ hour: 3, minute: 0 });
    expect(easternClock(summer.scanStartsAtMs)).toEqual({ hour: 2, minute: 50 });
  });

  it("starts 10 minutes before the London open during a clock-change week", () => {
    const transition = activeBellScan(Date.parse("2026-03-15T07:50:00.000Z"));
    expect(transition.bell).toBe("london");
    expect(transition.open).toBe(true);
    expect(easternClock(transition.presentationAtMs)).toEqual({ hour: 4, minute: 0 });
    expect(easternClock(transition.scanStartsAtMs)).toEqual({ hour: 3, minute: 50 });
    expect(bellWakeKind(Date.parse("2026-03-15T06:50:00.000Z"))).toBe("idle");
  });

  it("opens New York at 9:20am Eastern and wakes the listener before the scan", () => {
    const winter = activeBellScan(Date.parse("2026-01-15T14:20:00.000Z"));
    expect(winter.bell).toBe("new_york");
    expect(easternClock(winter.presentationAtMs)).toEqual({ hour: 9, minute: 30 });
    expect(easternClock(winter.scanStartsAtMs)).toEqual({ hour: 9, minute: 20 });
    expect(bellWakeKind(Date.parse("2026-01-15T07:48:30.000Z"))).toBe("listener");
    expect(bellWakeKind(Date.parse("2026-01-15T07:50:30.000Z"))).toBe("pipeline");
    expect(bellWakeKind(Date.parse("2026-01-15T12:00:00.000Z"))).toBe("idle");
  });
});
