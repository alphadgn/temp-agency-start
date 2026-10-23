import { describe, expect, it } from "vitest";

import { DEFAULT_PLAN, RESEARCH_EVERY_MS, deskRunStep } from "../plan";
import { worstCaseCents, stakeThatFitsUsd, type Intent } from "../supervisor";
import { fitStakeUsd, goLiveBlockers, type GoLiveFacts } from "../go-live";
import { parseStrategyCsv, CANONICAL_HEADERS, ruleHasExits, strategyVenueOf } from "../strategy";
import { decideRuleExit, ruleExitLevels, type RuleExitParams } from "../exits";

const autoPlan = { ...DEFAULT_PLAN, infoPolicy: "auto" as const };

describe("research never replaces trading", () => {
  it("100 consecutive empty runs still produce 100 strategy evaluations", () => {
    let lastResearchAt: number | null = null;
    let evaluations = 0;
    let research = 0;
    const start = Date.UTC(2026, 9, 11);
    for (let i = 0; i < 100; i++) {
      const now = start + i * 15 * 60_000;
      const step = deskRunStep({ plan: autoPlan, needsInfo: true, openPositions: 0, lastResearchAt, now });
      if (step.evaluateStrategy) evaluations += 1;
      if (step.action === "research") {
        research += 1;
        lastResearchAt = now;
      }
    }
    expect(evaluations).toBe(100);
    // 100 runs x 15 min = 25 hours: research at most once every 6 hours.
    expect(research).toBe(5);
  });

  it("does not research again inside six hours", () => {
    const now = Date.UTC(2026, 9, 21);
    const step = deskRunStep({ plan: autoPlan, needsInfo: true, openPositions: 0, lastResearchAt: now - RESEARCH_EVERY_MS + 1, now });
    expect(step.action).toBe("trade");
    expect(step.evaluateStrategy).toBe(true);
  });
});

const spot = (extra: Partial<Extract<Intent, { kind: "spot_buy" }>> = {}): Intent => ({
  kind: "spot_buy",
  tempId: 25,
  market: "kraken:XBT/USDC",
  questionId: "XBT/USDC",
  pair: "XBT/USDC",
  limitCents: 6_000_000,
  volume: 0.0005, // $30 cost
  edgePoints: 2,
  rationale: "test",
  ...extra,
});

describe("drawdown worst case", () => {
  it("is the whole cost when there is no stop", () => {
    expect(worstCaseCents(spot())).toBe(3000);
  });

  it("is (entry - stop) x qty plus fees on both sides when a stop is set", () => {
    // 5% stop: $60,000 -> $57,000; 0.4% fee per side.
    const w = worstCaseCents(spot({ stopCents: 5_700_000, feeRate: 0.004 }));
    // (300,000c x 0.0005) = 150 + 0.004 x 3000 = 12 + 0.004 x 2850 = 11.4
    expect(w).toBeCloseTo(173.4, 6);
  });

  it("keeps the 4% ceiling and reports what stake would fit on a $29 book", () => {
    const ctx = { mandate: { drawdownBps: 400 } as never, usedDrawdownBps: 154, bookSizeUsd: 29 };
    // 246bp of $29 = $0.71 left; with no stop the whole cost is at risk.
    expect(stakeThatFitsUsd(spot(), ctx)).toBe(0.71);
    expect(fitStakeUsd({ ceilingBps: 400, usedBps: 154, bookUsd: 29, stopPct: null, feeRate: 0.004 })).toBe(0.71);
    // A 5% stop: 0.7134 / 0.058 = $12.30.
    expect(fitStakeUsd({ ceilingBps: 400, usedBps: 154, bookUsd: 29, stopPct: 5, feeRate: 0.004 })).toBe(12.3);
  });
});

const facts = (over: Partial<GoLiveFacts> = {}): GoLiveFacts => ({
  venue: "kraken",
  strategyFound: true,
  strategyVenue: null,
  hasExits: false,
  hasStops: false,
  venueConnected: true,
  venueCanTrade: true,
  canCancel: null,
  killSwitch: false,
  postedTemps: 1,
  linkedWallet: true,
  capsComplete: true,
  freeCashUsd: 100,
  sizes: [],
  ...over,
});

describe("Go live blockers", () => {
  it("clear facts go live", () => {
    expect(goLiveBlockers(facts())).toEqual([]);
  });
  it("Robinhood with no key is blocked and says so", () => {
    expect(goLiveBlockers(facts({ venue: "robinhood", venueConnected: false })).join(" ")).toMatch(/Robinhood: not connected/);
  });
  it("the kill switch blocks", () => {
    expect(goLiveBlockers(facts({ killSwitch: true })).length).toBe(1);
  });
  it("a stop strategy without Kraken cancel permission blocks", () => {
    expect(goLiveBlockers(facts({ hasStops: true, canCancel: false })).length).toBe(1);
  });
  it("an account too small for the minimum under the ceiling blocks", () => {
    const b = goLiveBlockers(facts({ sizes: [{ asset: "BTC", minOrderUsd: 5, fitStakeUsd: 0.71 }] }));
    expect(b.join(" ")).toMatch(/too small/);
  });
});

describe("user strategy exit and venue columns", () => {
  it("parses take_profit/stop_loss/trailing/max_hold and venue", () => {
    const headers = [...CANONICAL_HEADERS, "take_profit_pct", "stop_loss_pct", "trailing_stop_pct", "max_hold_hours", "venue"];
    const row = "BTC,any,0,30,0,0,6,50,10,auto,3,150,2,,8,4,3,48,kraken";
    const parsed = parseStrategyCsv(`${headers.join(",")}\n${row}`);
    expect(parsed.rejected).toEqual([]);
    const r = parsed.rules[0]!;
    expect([r.take_profit_pct, r.stop_loss_pct, r.trailing_stop_pct, r.max_hold_hours, r.venue]).toEqual([8, 4, 3, 48, "kraken"]);
    expect(ruleHasExits(r)).toBe(true);
    expect(strategyVenueOf(parsed.rules)).toBe("kraken");
  });
});

describe("rule exits", () => {
  const params: RuleExitParams = { kind: "rule_exits", stop_loss_pct: 4, take_profit_pct: 8, trailing_stop_pct: null, max_hold_hours: 48, timeframe_minutes: 60 };
  const pos = { openedQty: 1, remainingQty: 1, entry: 100, stop: 96, target: 108, lastBreakoutHigh: null, trimsDone: 0, openedAt: 0 };
  const candle = (l: number, h: number) => [{ t: 1, o: 100, h, l, c: 100, v: 1 }];

  it("sets the stop and target from the entry", () => {
    expect(ruleExitLevels(100, params)).toEqual({ stop: 96, target: 108 });
  });
  it("sells everything when the low touches the stop", () => {
    expect(decideRuleExit({ position: pos, candles: candle(95, 101), params, now: 1000 }).kind).toBe("sell_all");
  });
  it("sells everything at the take-profit", () => {
    const a = decideRuleExit({ position: pos, candles: candle(99, 109), params, now: 1000 });
    expect(a.kind === "sell_all" && a.reason).toBe("target");
  });
  it("sells at max hold when forced (profit-first otherwise)", () => {
    const a = decideRuleExit({ position: pos, candles: candle(99, 101), params: { ...params, force_exit_at_max_hold: true }, now: 48 * 3_600_000 });
    expect(a.kind === "sell_all" && a.reason).toBe("max_hold");
  });
});
