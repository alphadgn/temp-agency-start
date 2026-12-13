import { describe, expect, it } from "vitest";
import { committedExposure } from "../order-exposure";
const scope = { proposalId: "current", tempId: 25, strategyId: "s1", symbol: "BTC-USD" };
const entry = { id: "p1", temp_id: 25, strategy_id: "s1", symbol: "BTC-USD", pair: null, state: "resting", size: 2, filled_size: 0, limit_cents: 10000 };
const position = { proposal_id: "p1", temp_id: 25, strategy_id: "s1", symbol: "BTC-USD", remaining_qty: 0.5, entry_price: 100 };
describe("committed account exposure", () => {
  it.each(["approved", "placing", "placed", "resting", "unknown"])("reserves %s orders in every scope", (state) => {
    expect(committedExposure([], [{ ...entry, state }], scope)).toEqual({ totalAllocatedExposureUsd: 200, agentExposureUsd: 200, strategyExposureUsd: 200, assetExposureUsd: 200, openPositionsCount: 1 });
  });
  it("counts linked partial fills once and keeps the unfilled remainder", () => {
    const got = committedExposure([position], [{ ...entry, filled_size: 0.5 }], scope);
    expect(got.totalAllocatedExposureUsd).toBe(200);
    expect(got.openPositionsCount).toBe(1);
  });
  it("does not release reported fills before their position is represented", () => {
    expect(committedExposure([], [{ ...entry, filled_size: 0.5 }], scope).totalAllocatedExposureUsd).toBe(200);
  });
  it("excludes the candidate reservation and terminal orders", () => {
    expect(committedExposure([], [{ ...entry, id: "current" }, { ...entry, state: "failed" }], scope).totalAllocatedExposureUsd).toBe(0);
  });
  it("reserves old pending orders independent of today's spending window", () => {
    expect(committedExposure([], [entry], scope).openPositionsCount).toBe(1);
  });
  it("separates agent, strategy and asset scopes", () => {
    const got = committedExposure([], [{ ...entry, temp_id: 26, strategy_id: "s2", symbol: "ETH-USD" }], scope);
    expect(got.totalAllocatedExposureUsd).toBe(200);
    expect([got.agentExposureUsd, got.strategyExposureUsd, got.assetExposureUsd]).toEqual([0, 0, 0]);
  });
  it("refuses unknown position prices instead of valuing them at zero", () => {
    expect(() => committedExposure([{ ...position, entry_price: null }], [], scope)).toThrow("unreadable");
  });
});
