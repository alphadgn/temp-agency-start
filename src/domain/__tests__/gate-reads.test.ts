import { describe, expect, it } from "vitest";

import { completeGateReadError, gateReadFailures, preflightWithReads } from "@/domain/gate-reads";

const clean = { profile: null, wallet: null, armedStrategy: null, openPositions: null, todayProposals: null, todayClosedPositions: null };

describe("safety gate record reads", () => {
  it("passes the venue pre-flight through when every record was read", () => {
    expect(gateReadFailures(clean)).toEqual([]);
    expect(preflightWithReads([], true, "ok")).toEqual({ ok: true, detail: "ok" });
    expect(preflightWithReads([], false, "venue refused")).toEqual({ ok: false, detail: "venue refused" });
  });

  it("refuses when open positions or today's losses could not be read", () => {
    const failures = gateReadFailures({ ...clean, openPositions: { message: "timeout" }, todayClosedPositions: { message: "timeout" } });
    expect(failures).toEqual(["open positions", "today's closed positions"]);
    const result = preflightWithReads(failures, true, "ok");
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("open positions");
    expect(result.detail).toContain("no order was sent");
  });
});

it("refuses truncated or uncounted account risk reads", () => {
  expect(completeGateReadError({ error: null, data: [1], count: 2 })).toBeInstanceOf(Error);
  expect(completeGateReadError({ error: null, data: [], count: null })).toBeInstanceOf(Error);
  expect(completeGateReadError({ error: null, data: [1], count: 1 })).toBeNull();
});
