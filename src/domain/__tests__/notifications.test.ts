import { describe, expect, it } from "vitest";

import { MARKET_ALERT_DEGREES, badgeAnchors, severityOf, unreadBadges } from "@/domain/notifications";

describe("notification severities", () => {
  it("paper is green whatever happened", () => {
    expect(severityOf({ kind: "fill_buy", mode: "paper" })).toBe("paper");
    expect(severityOf({ kind: "fill_sell", mode: "paper", reason: "stop" })).toBe("paper");
    expect(severityOf({ kind: "proposal", mode: "paper" })).toBe("paper");
  });
  it("live low: buy fills, take-profits, proposals, risk reviews", () => {
    expect(severityOf({ kind: "fill_buy", mode: "live" })).toBe("live_low");
    expect(severityOf({ kind: "fill_sell", mode: "live", reason: "target" })).toBe("live_low");
    expect(severityOf({ kind: "proposal", mode: "live" })).toBe("live_low");
    expect(severityOf({ kind: "risk_review" })).toBe("live_low");
  });
  it("live severe: a stop-loss sale and a category turning Failing", () => {
    expect(severityOf({ kind: "fill_sell", mode: "live", reason: "stop" })).toBe("live_severe");
    expect(severityOf({ kind: "category_failing" })).toBe("live_severe");
  });
  it("critical: unprotected positions and exits failing 3+ times", () => {
    expect(severityOf({ kind: "unprotected" })).toBe("critical");
    expect(severityOf({ kind: "exit_failed", failures: 3 })).toBe("critical");
    expect(severityOf({ kind: "exit_failed", failures: 2 })).toBe("live_severe");
  });
  it("badges: one per level with unread items, most severe first; read items drop out", () => {
    const rows = [
      { severity: "paper" as const, read: false },
      { severity: "critical" as const, read: false },
      { severity: "critical" as const, read: true },
      { severity: "live_low" as const, read: false },
      { severity: "live_low" as const, read: false },
    ];
    expect(unreadBadges(rows)).toEqual([
      { severity: "critical", count: 1 },
      { severity: "live_low", count: 2 },
      { severity: "paper", count: 1 },
    ]);
    expect(unreadBadges(rows.map((r) => ({ ...r, read: true })))).toEqual([]);
  });
  it("puts numbered badges on the rim and keeps them off the market-alert slot", () => {
    const open = badgeAnchors(3, false);
    expect(open).toHaveLength(3);
    const reserved = badgeAnchors(3, true);
    expect(reserved).toHaveLength(3);
    for (const deg of reserved) {
      const delta = Math.min(Math.abs(deg - MARKET_ALERT_DEGREES), 360 - Math.abs(deg - MARKET_ALERT_DEGREES));
      expect(delta).toBeGreaterThan(20);
    }
  });
});
