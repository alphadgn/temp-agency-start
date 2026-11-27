import { describe, expect, it } from "vitest";
import {
  hashTarget,
  notificationHref,
  parseNotificationHref,
  proposalHref,
  tradeAnchor,
} from "@/domain/notification-routing";

describe("notification routing", () => {
  it("every market update opens Current Market Conditions, including legacy notices", () => {
    for (const link of [null, "/risk-review", "/risk-review#latest-review", "/risk-review#market-conditions"]) {
      expect(notificationHref({ kind: "market_conditions", link })).toBe("/risk-review#market-conditions");
    }
  });
  it("risk review opens the suggestions", () => {
    expect(notificationHref({ kind: "risk_review", link: "/risk-review" })).toBe("/risk-review#suggestions");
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
