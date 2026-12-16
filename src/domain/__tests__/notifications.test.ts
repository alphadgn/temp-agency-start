import { describe, expect, it } from "vitest";

import {
  filterVisibleNotifications,
  formatNotificationTimestamp,
  SEVERITY_LABEL,
  severityOf,
  thinkTankCycleNotice,
  unreadBadges,
} from "@/domain/notifications";

describe("notification severities", () => {
  it("paper is green whatever happened", () => {
    expect(severityOf({ kind: "fill_buy", mode: "paper" })).toBe("paper");
    expect(severityOf({ kind: "fill_sell", mode: "paper", reason: "stop" })).toBe("paper");
    expect(severityOf({ kind: "proposal", mode: "paper" })).toBe("paper");
  });
  it("live low: buy fills, take-profits, proposals", () => {
    expect(severityOf({ kind: "fill_buy", mode: "live" })).toBe("live_low");
    expect(severityOf({ kind: "fill_sell", mode: "live", reason: "target" })).toBe("live_low");
    expect(severityOf({ kind: "proposal", mode: "live" })).toBe("live_low");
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

  it("Think Tank Cycle Reports are their own groups, one for London and one for New York, never Live", () => {
    expect(severityOf({ kind: "think_tank_cycle", session: "london" })).toBe("think_tank_london");
    expect(severityOf({ kind: "think_tank_cycle", session: "new_york" })).toBe("think_tank_new_york");
    expect(SEVERITY_LABEL.think_tank_london).toBe("Think Tank Cycle Reports · London");
    expect(SEVERITY_LABEL.think_tank_new_york).toBe("Think Tank Cycle Reports · New York");
  });
  it("a cycle report notice names its session, opens that session's reports and is sent once per bell", () => {
    const london = thinkTankCycleNotice("london", 2, "london@2026-12-16T08:00:00.000Z");
    expect(london.title).toBe("Think Tank Cycle Report · London is ready");
    expect(london.body).toBe("2 setups filed by the Chief of Staff for the London open. Informational only. No order was placed.");
    expect(london.link).toBe("/think-tank-reports#london-reports");
    expect(london.dedupeKey).toBe("think-tank-cycle:london@2026-12-16T08:00:00.000Z");
    const newYork = thinkTankCycleNotice("new_york", 0, "new_york@2026-12-16T14:30:00.000Z");
    expect(newYork.title).toBe("Think Tank Cycle Report · New York is ready");
    expect(newYork.body).toBe("No qualifying setup was filed for the New York open. Informational only. No order was placed.");
    expect(newYork.link).toBe("/think-tank-reports#new-york-reports");
    expect(thinkTankCycleNotice("london", 1, "s").body).toContain("1 setup filed");
    expect(thinkTankCycleNotice("london", null, "s").body).toBe("The London scan is complete. Informational only. No order was placed.");
  });

  it("the retired daily risk review notice is shown to nobody; market updates stay admin-only; cycle reports are not hidden", () => {
    const feed = [
      { id: "1", kind: "risk_review", link: "/admin/risk-review#suggestions" },
      { id: "2", kind: "market_conditions", link: "/risk-review#market-conditions" },
      { id: "3", kind: "proposal", link: "/dashboard#proposals" },
      { id: "4", kind: "other", link: "/risk-review" },
      { id: "5", kind: "think_tank_cycle", link: "/think-tank-reports#london-reports" },
    ];
    expect(filterVisibleNotifications(feed, null).map((x) => x.id)).toEqual(["3", "5"]);
    expect(filterVisibleNotifications(feed, "support").map((x) => x.id)).toEqual(["3", "5"]);
    expect(filterVisibleNotifications(feed, "admin").map((x) => x.id)).toEqual(["2", "3", "4", "5"]);
    expect(filterVisibleNotifications(feed, "super_admin").map((x) => x.id)).toEqual(["2", "3", "4", "5"]);
  });

  it("formats notification dates and times clearly in UTC and handles invalid timestamps", () => {
    expect(formatNotificationTimestamp("2026-11-24T20:00:00.000Z")).toBe("2026-11-24 · 20:00 UTC");
    expect(formatNotificationTimestamp("not-a-date")).toBe("Time unknown");
  });
});
