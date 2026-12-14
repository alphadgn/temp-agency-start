import { describe, expect, it } from "vitest";
import { ideaState, tradeIdeaSchema, type TradeIdea } from "../trade-idea";
import { ideaFingerprint } from "@/lib/trade-idea.server";
import { playbookIdea } from "../trade-idea-adapters";
const now = Date.parse("2026-12-13T14:20:00Z");
function idea(): TradeIdea {
  return { userId: null, sourceType: "scan", sourceRef: "new_york:BTC", mode: "research", venue: "kraken",
    instrument: "BTCUSD", direction: "long", strategyId: null, strategyVersion: null, timeframe: "4h", orderType: "limit",
    entryLow: 100, entryHigh: 101, stop: 95, targets: [115], riskReward: 3, sizing: {},
    evidence: [{ source: "Kraken OHLC", observedAt: new Date(now).toISOString(), indicator: "close", value: 100, timeframe: "4h", calculation: "closed bar" }],
    assumptions: {}, confidence: "high", confidenceMeaning: "Checklist grade", validation: [{ check: "source", passed: true, detail: "read" }],
    invalidation: "below stop", expiresAt: new Date(now + 600_000).toISOString(), windowKey: "ny-slot" };
}
describe("canonical trade ideas", () => {
  it("makes a duplicate invariant to object property order", () => {
    const a = idea(); a.assumptions = { fee: 0.8, slippage: 1 };
    const b = idea(); b.assumptions = { slippage: 1, fee: 0.8 };
    expect(ideaFingerprint(a)).toEqual(ideaFingerprint(b));
  });
  it("keeps owners separate", () => {
    expect(ideaFingerprint({ ...idea(), userId: "00000000-0000-4000-8000-000000000001" }).dedupeKey)
      .not.toBe(ideaFingerprint({ ...idea(), userId: "00000000-0000-4000-8000-000000000002" }).dedupeKey);
  });
  it("new evidence creates a new fingerprint", () => {
    expect(ideaFingerprint(idea()).dedupeKey).not.toBe(ideaFingerprint({ ...idea(), stop: 94 }).dedupeKey);
  });
  it("validates evidence without granting authority", () => {
    expect(ideaState(idea(), now)).toEqual({ state: "validated", reason: "Evidence checks passed. No trading authority is granted." });
  });
  it("missing evidence stays incomplete", () => {
    expect(ideaState({ ...idea(), stop: null }, now).state).toBe("incomplete");
    expect(ideaState({ ...idea(), validation: [] }, now).state).toBe("incomplete");
  });
  it("failed checks reject", () => {
    expect(ideaState({ ...idea(), validation: [{ check: "fact", passed: false, detail: "contradiction" }] }, now).state).toBe("rejected");
  });
  it("expires exactly at the window boundary", () => {
    expect(ideaState(idea(), now + 600_000).state).toBe("expired");
  });
  it("never accepts zero as a real entry", () => {
    expect(tradeIdeaSchema.safeParse({ ...idea(), entryLow: 0 }).success).toBe(false);
  });
  it("reversed entry ranges reject", () => {
    expect(ideaState({ ...idea(), entryLow: 102 }, now).state).toBe("rejected");
  });
  it("Playbook missing price remains null, never a fabricated zero", () => {
    const p = playbookIdea({ userId: "00000000-0000-4000-8000-000000000001", entryId: "entry", venue: "kraken", asset: "BTC",
      signalAt: new Date(now).toISOString(), observedPrice: null, why: ["matched"], conditions: {} });
    expect(p.entryLow).toBeNull(); expect(ideaState(p, now).state).toBe("incomplete");
  });
});
