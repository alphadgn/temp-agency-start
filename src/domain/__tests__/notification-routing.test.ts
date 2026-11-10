import { describe, expect, it } from "vitest";
import { hashTarget, notificationHref, proposalHref, tradeAnchor } from "@/domain/notification-routing";

describe("notification routing", () => {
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
});
