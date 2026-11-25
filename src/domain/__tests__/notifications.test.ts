import { describe, expect, it } from "vitest";

import {
  filterVisibleNotifications,
  formatNotificationTimestamp,
  severityOf,
  unreadBadges,
} from "@/domain/notifications";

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

  it("hides risk review and market condition updates from non-admins and support, keeps them for admin and super_admin", () => {
    const feed = [
      { id: "1", kind: "risk_review", link: "/risk-review#suggestions" },
      { id: "2", kind: "market_conditions", link: "/risk-review#market-conditions" },
      { id: "3", kind: "proposal", link: "/dashboard#proposals" },
      { id: "4", kind: "other", link: "/risk-review" },
    ];
    expect(filterVisibleNotifications(feed, null).map((x) => x.id)).toEqual(["3"]);
    expect(filterVisibleNotifications(feed, "support").map((x) => x.id)).toEqual(["3"]);
    expect(filterVisibleNotifications(feed, "admin").map((x) => x.id)).toEqual(["1", "2", "3", "4"]);
    expect(filterVisibleNotifications(feed, "super_admin").map((x) => x.id)).toEqual(["1", "2", "3", "4"]);
  });

  it("formats notification dates and times clearly in UTC and handles invalid timestamps", () => {
    expect(formatNotificationTimestamp("2026-11-24T20:00:00.000Z")).toBe("2026-11-24 · 20:00 UTC");
    expect(formatNotificationTimestamp("not-a-date")).toBe("Time unknown");
  });
});
