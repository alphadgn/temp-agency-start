import { describe, expect, it } from "vitest";
import { nextAgentName, strategyDisplayName, strategyLabel, uniqueStrategyOptions } from "@/domain/strategy-names";

describe("one naming source for strategies", () => {
  it("maps older stored names to the current ones", () => {
    expect(strategyDisplayName("Perfect Pullback strategy")).toBe("Perfect Pullback");
    expect(strategyDisplayName("Re-entry: limit + trail (paper)")).toBe("Re-entry6 (limit + trail, paper)");
    expect(strategyDisplayName("Hedge Point sweep #2")).toBe("Hedge Point2");
    expect(strategyDisplayName("Pullback sweep #1")).toBe("Pullback1");
    expect(strategyDisplayName("Kalshi prediction-market model")).toBe("Kalshi1");
    expect(strategyDisplayName("Re-entry strategy (armed)")).toBe("Re-entry strategy");
  });

  it("marks only the armed strategy with (armed)", () => {
    expect(strategyLabel({ name: "Re-entry strategy", armed: true })).toBe("Re-entry strategy (armed)");
    expect(strategyLabel({ name: "My Kraken strategy", armed: false })).toBe("My Kraken strategy");
  });

  it("shows the same strategy saved twice once, and never repeats a label", () => {
    const out = uniqueStrategyOptions([
      { id: "a", name: "Re-entry strategy (house copy, Balanced, $50)", armed: false, fingerprint: "reentry:B" },
      { id: "b", name: "Re-entry strategy (house copy, Balanced, $50)", armed: false, fingerprint: "reentry:B" },
      { id: "c", name: "Re-entry strategy", armed: true, fingerprint: "reentry:A" },
      { id: "d", name: "Re-entry strategy", armed: false, fingerprint: "reentry:C" },
    ]);
    expect(out.map((s) => s.id)).toEqual(["c", "a", "d"]);
    expect(out[0]!.label).toBe("Re-entry strategy (armed)");
    expect(new Set(out.map((s) => s.label)).size).toBe(out.length);
  });

  it("research agents keep numbering per family and never reuse a number", () => {
    const names = ["Re-entry1", "Re-entry6", "Pullback2", "Hedge Point1", "Kalshi1"];
    expect(nextAgentName("Re-entry", names)).toBe("Re-entry7");
    expect(nextAgentName("Pullback", names)).toBe("Pullback3");
    expect(nextAgentName("Hedge Point", names)).toBe("Hedge Point2");
    expect(nextAgentName("Kalshi", names)).toBe("Kalshi2");
  });
});
