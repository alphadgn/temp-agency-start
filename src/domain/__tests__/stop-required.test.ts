import { describe, expect, it } from "vitest";

import { nativeTrailingPct, positionStopProblem, ruleHasStop, rulesStopProblem, stopLossUsdOfTrade } from "@/domain/stop-required";
import { evaluateSpotRule } from "@/domain/rule-check";
import { presetRules } from "@/domain/presets";
import { EVENT_EDGE_DEFAULTS, eventEdgeParamsSchema } from "@/domain/kalshi-event-edge";

const base = presetRules("balanced")[0]!;
const facts = {
  asset: base.asset, edgePoints: 50, calibratedPmPoints: 0, costUsd: 4, volume: 0.0001, spreadBps: 1, volume24hUsd: 1e9, depthUsd: 1e9,
  openPositions: 0, spentTodayCents: 0, symbolExposureCents: 0, bucketExposureCents: 0, rsi: 50,
};

describe("every strategy and trade has a stop", () => {
  it("a rule missing the stop-loss or the trailing stop cannot be saved", () => {
    expect(ruleHasStop({ stop_loss_pct: null, trailing_stop_pct: null })).toBe(false);
    expect(ruleHasStop({ stop_loss_pct: 0, trailing_stop_pct: 0 })).toBe(false);
    expect(rulesStopProblem([{ asset: "BTC", stop_loss_pct: 5, trailing_stop_pct: null }])).toMatch(/rule 1 \(BTC\) has no trailing stop/);
    expect(rulesStopProblem([{ asset: "ETH", stop_loss_pct: null, trailing_stop_pct: 2 }])).toMatch(/rule 1 \(ETH\) has no stop-loss/);
  });

  it("both a stop-loss and a trailing stop are required", () => {
    expect(rulesStopProblem([{ stop_loss_pct: 3.5, trailing_stop_pct: 3.5 }])).toBeNull();
  });

  it("house strategies carry a 3.5% stop-loss and a 3.5% trailing stop", () => {
    for (const id of ["cautious", "balanced", "aggressive"] as const) {
      for (const r of presetRules(id)) {
        expect(r.stop_loss_pct).toBe(3.5);
        expect(r.trailing_stop_pct).toBe(3.5);
      }
    }
  });

  it("stop dollars are a percent of the trade amount, not the asset", () => {
    expect(stopLossUsdOfTrade(4, 3.5)).toBe(0.14);
    expect(stopLossUsdOfTrade(100, 3.5)).toBe(3.5);
  });

  it("an entry on a rule with only one of the two stops is refused", () => {
    expect(evaluateSpotRule({ ...base, trailing_stop_pct: null }, facts).pass).toBe(false);
  });

  it("an entry on a rule without a stop is refused, paper and live", () => {
    const ev = evaluateSpotRule({ ...base, stop_loss_pct: null, trailing_stop_pct: null }, facts);
    expect(ev.pass).toBe(false);
    expect(ev.checks.find((c) => c.field === "stop_loss")?.pass).toBe(false);
  });

  it("an entry with a rule stop passes the stop check", () => {
    const ev = evaluateSpotRule({ ...base, stop_loss_pct: 5 }, facts);
    expect(ev.checks.find((c) => c.field === "stop_loss")).toMatchObject({ pass: true, text: "stop: stop-loss 5%, trailing 3.5% of the trade amount ✓" });
  });

  it("a strategy's own stop (Pullback, Hedge Point) decides when given; zero is refused", () => {
    expect(evaluateSpotRule({ ...base, stop_loss_pct: null }, { ...facts, stopPrice: 61000 }).checks.find((c) => c.field === "stop_loss")?.pass).toBe(true);
    expect(evaluateSpotRule({ ...base, stop_loss_pct: 5 }, { ...facts, stopPrice: 0 }).checks.find((c) => c.field === "stop_loss")?.pass).toBe(false);
  });

  it("no position opens without a stop price", () => {
    expect(positionStopProblem(0)).not.toBeNull();
    expect(positionStopProblem(Number.NaN)).not.toBeNull();
    expect(positionStopProblem(101.5)).toBeNull();
  });

  it("Kraken uses its native trailing-stop order only when the trail is at least as tight as any fixed stop", () => {
    expect(nativeTrailingPct({ stop_loss_pct: null, trailing_stop_pct: 2 })).toBe(2);
    expect(nativeTrailingPct({ stop_loss_pct: 5, trailing_stop_pct: 2 })).toBe(2);
    expect(nativeTrailingPct({ stop_loss_pct: 1, trailing_stop_pct: 2 })).toBeNull();
    expect(nativeTrailingPct({ stop_loss_pct: 5, trailing_stop_pct: null })).toBeNull();
  });

  it("Kalshi event contracts have no stop setting at all", () => {
    expect("stop_loss_pct" in EVENT_EDGE_DEFAULTS).toBe(false);
    expect(eventEdgeParamsSchema.parse({ stop_loss_pct: 50 })).not.toHaveProperty("stop_loss_pct");
  });
});
