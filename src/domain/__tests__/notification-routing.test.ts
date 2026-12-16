import { describe, expect, it } from "vitest";
import {
  hashTarget,
  notificationHref,
  parseNotificationHref,
  proposalHref,
  thinkTankReportHref,
  tradeAnchor,
} from "@/domain/notification-routing";

describe("notification routing", () => {
  it("every market update opens Current Market Conditions, including legacy notices", () => {
    for (const link of [null, "/risk-review", "/risk-review#latest-review", "/risk-review#market-conditions"]) {
      expect(notificationHref({ kind: "market_conditions", link })).toBe("/strategy/signals#market-conditions");
    }
  });
  it("legacy risk review links open the admin-only screen, never the removed page", () => {
    expect(notificationHref({ kind: "other", link: "/admin/risk-review" })).toBe("/admin/risk-review#suggestions");
    expect(notificationHref({ kind: "other", link: "/risk-review#latest-review" })).toBe("/admin/risk-review#suggestions");
  });
  it("cycle reports open the reports page at their own session", () => {
    expect(thinkTankReportHref("london")).toBe("/think-tank-reports#london-reports");
    expect(thinkTankReportHref("new_york")).toBe("/think-tank-reports#new-york-reports");
    expect(notificationHref({ kind: "think_tank_cycle", link: thinkTankReportHref("new_york") })).toBe("/think-tank-reports#new-york-reports");
    expect(notificationHref({ kind: "think_tank_cycle", link: null })).toBe("/think-tank-reports");
  });
  it("fills anchor to that trade on the dashboard", () => {
    expect(tradeAnchor(25, "XBT/USDC")).toBe("trade-25-xbt-usdc");
    expect(hashTarget("#trade-25-xbt-usdc").fallback).toBe("open-positions");
  });
  it("proposals open the pending proposal", () => {
    expect(proposalHref("abc")).toBe("/dashboard#proposal-abc");
    expect(hashTarget("#proposal-abc").fallback).toBe("proposals");
  });
  it("falls back from suggestions to latest-review and splits internal links cleanly", () => {
    expect(hashTarget("#suggestions")).toEqual({ id: "suggestions", fallback: "latest-review" });
    expect(parseNotificationHref("/risk-review#market-conditions")).toEqual({
      path: "/risk-review",
      hash: "#market-conditions",
    });
    expect(parseNotificationHref("/dashboard")).toEqual({ path: "/dashboard", hash: "" });
  });
});
