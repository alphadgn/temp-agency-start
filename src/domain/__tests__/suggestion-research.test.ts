import { describe, expect, it } from "vitest";
import { configHash, suggestionResearchChecks } from "../suggestion-research";

const config = { type: "spot", signal: { kind: "reentry" }, exit: { stop: { kind: "pct", pct: 3.5 }, trail: { kind: "pct", pct: 3.5 } } };
const base = { config, budget: 250, stake: 10, startedAt: 0, now: 100_000, pLoss90: null };
const trade = { openedAt: 100, closedAt: 200, entry: 100, exit: 110, qty: 1, entryFee: 1, exitFee: 1, netUsd: 8 };
describe("recorded suggestion research checks", () => {
  it("no trades cannot pass fact-check or QC", () => {
    expect(suggestionResearchChecks({ ...base, trades: [] }).map((s) => s.status)).toEqual(["passed", "waiting", "waiting"]);
  });
  it("both protective stops are required", () => {
    expect(suggestionResearchChecks({ ...base, config: { ...config, exit: { ...config.exit, trail: { kind: "off" } } }, trades: [] })[0]?.status).toBe("blocked");
  });
  it("fact-check recomputes net after both fees", () => {
    expect(suggestionResearchChecks({ ...base, trades: [trade] })[1]?.status).toBe("passed");
    expect(suggestionResearchChecks({ ...base, trades: [{ ...trade, netUsd: 10 }] })[1]?.status).toBe("blocked");
  });
  it("unknown prices do not become zero", () => {
    expect(suggestionResearchChecks({ ...base, trades: [{ ...trade, entry: null }] })[1]?.status).toBe("blocked");
  });
  it("QC waits on holdout and benchmark evidence even with profitable trades", () => {
    expect(suggestionResearchChecks({ ...base, trades: [trade] })[2]?.status).toBe("waiting");
  });
  it("changed configurations have different immutable evidence identities", async () => {
    expect(await configHash(config)).not.toBe(await configHash({ ...config, exit: { ...config.exit, stop: { kind: "pct", pct: 2 } } }));
    expect(await configHash({ b: 2, a: 1 })).toBe(await configHash({ a: 1, b: 2 }));
  });
});