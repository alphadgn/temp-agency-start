import { describe, expect, it } from "vitest";

import {
  EVENT_EDGE_DEFAULTS,
  backtestEventEdge,
  dailyEventTicker,
  decideEventMarket,
  eventEdgeParamsSchema,
  kalshiTakerFee,
  nearStrikes,
  priceEventMarket,
  type SettledSample,
} from "../kalshi-event-edge";

const P = { ...EVENT_EDGE_DEFAULTS, bankroll_usd: 100, max_stake_usd: 6, daily_cap_usd: 24, kelly_fraction: 0.25, edge_floor_pts: 5, slippage_cents: 1, max_spread_cents: 5 };

describe("Kalshi fee", () => {
  it("follows the published schedule: 0.07 x C x P x (1 - P), rounded up to $0.0001", () => {
    expect(kalshiTakerFee(0.5, 100)).toBe(1.75);
    expect(kalshiTakerFee(0.1, 100)).toBe(0.63);
    expect(kalshiTakerFee(0.5, 1)).toBe(0.0175);
    expect(kalshiTakerFee(0.33, 3)).toBe(0.0465);
    expect(kalshiTakerFee(0.5, 10, 2)).toBe(0.35);
  });
});

describe("model probability", () => {
  it("at the money is just under one half and a deep in-the-money strike is near one", () => {
    const atm = priceEventMarket({ strikeType: "greater", floor: 100_000, cap: null }, 100_000, 0.5, 24)!;
    expect(atm).toBeGreaterThan(0.49);
    expect(atm).toBeLessThan(0.5);
    expect(priceEventMarket({ strikeType: "greater", floor: 90_000, cap: null }, 100_000, 0.5, 24)!).toBeGreaterThan(0.99);
  });
  it("prices less-than and between strikes and refuses unknown ones", () => {
    expect(priceEventMarket({ strikeType: "less", floor: null, cap: 100_000 }, 100_000, 0.5, 24)!).toBeGreaterThan(0.5);
    const between = priceEventMarket({ strikeType: "between", floor: 99_000, cap: 101_000 }, 100_000, 0.5, 24)!;
    expect(between).toBeGreaterThan(0);
    expect(between).toBeLessThan(1);
    expect(priceEventMarket({ strikeType: "custom", floor: 1, cap: 2 }, 100_000, 0.5, 24)).toBeNull();
  });
});

describe("decision", () => {
  const base = { hoursLeft: 2, feeMultiplier: 1, params: P, roomUsd: 24 };
  it("buys YES when the model beats ask + fee + spread by the floor, sized by capped quarter Kelly", () => {
    const d = decideEventMarket({ ...base, pYes: 0.7, yesAsk: 0.5, yesBid: 0.48 });
    expect(d.action).toBe("buy_yes");
    // edge = 0.70 - 0.50 price - 0.0175 fee - 0.02 spread = 16.25 pts; full Kelly (0.7-0.5175)/(1-0.5175) = 0.378; quarter of $100 = $9.46, capped at $6.
    expect(d.edgePts).toBe(16.25);
    expect(d.kellyFull!).toBeCloseTo(0.3782, 3);
    expect(d.contracts).toBe(11);
    expect(d.costUsd).toBeLessThanOrEqual(6);
  });
  it("buys NO at 1 - yes bid when the model says the market is too high", () => {
    const d = decideEventMarket({ ...base, pYes: 0.2, yesAsk: 0.42, yesBid: 0.4 });
    expect(d.action).toBe("buy_no");
    expect(d.price).toBeCloseTo(0.6, 9);
  });
  it("stands aside below the floor, outside the window, unpriced, on a wide spread, or with no room left", () => {
    expect(decideEventMarket({ ...base, pYes: 0.53, yesAsk: 0.5, yesBid: 0.49 }).reason).toMatch(/below the 5 pt floor/);
    expect(decideEventMarket({ ...base, hoursLeft: 30, pYes: 0.9, yesAsk: 0.5, yesBid: 0.49 }).reason).toMatch(/outside/);
    expect(decideEventMarket({ ...base, pYes: null, yesAsk: 0.5, yesBid: 0.49 }).reason).toMatch(/unpriced/);
    expect(decideEventMarket({ ...base, pYes: 0.9, yesAsk: 0.6, yesBid: 0.4 }).reason).toMatch(/spread 20c/);
    expect(decideEventMarket({ ...base, roomUsd: 0.1, pYes: 0.9, yesAsk: 0.5, yesBid: 0.49 }).reason).toMatch(/daily cap used up/);
  });
  it("skips contracts outside the price band", () => {
    expect(decideEventMarket({ ...base, pYes: 0.2, yesAsk: 0.02, yesBid: 0.01 }).action).toBe("stand_aside");
  });
  it("a higher edge floor or a wider spread turns a trade into a stand-aside", () => {
    expect(decideEventMarket({ ...base, params: { ...P, edge_floor_pts: 20 }, pYes: 0.7, yesAsk: 0.5, yesBid: 0.48 }).action).toBe("stand_aside");
    // 0.60 - 0.50 - 0.0175 - 0.02 = 6.25 pts: clears the 5 pt floor.
    expect(decideEventMarket({ ...base, pYes: 0.6, yesAsk: 0.5, yesBid: 0.48 }).action).toBe("buy_yes");
    // Same price, 4c spread: 4.25 pts, below the floor.
    expect(decideEventMarket({ ...base, pYes: 0.6, yesAsk: 0.5, yesBid: 0.46 }).action).toBe("stand_aside");
  });
  it("needs a two-sided book: without a bid the spread is unknown", () => {
    expect(decideEventMarket({ ...base, pYes: 0.9, yesAsk: 0.5, yesBid: null }).reason).toMatch(/spread is unknown/);
  });
  it("settings are validated on the server", () => {
    expect(eventEdgeParamsSchema.safeParse({ kelly_fraction: 0.9 }).success).toBe(false);
    expect(eventEdgeParamsSchema.safeParse({ min_hours_left: 5, max_hours_left: 2 }).success).toBe(false);
    expect(eventEdgeParamsSchema.safeParse({ max_stake_usd: 50, daily_cap_usd: 10 }).success).toBe(false);
  });
});

describe("settled-contract backtest", () => {
  const H = 3_600_000;
  const close = 2000 * H;
  // Bitcoin oscillating 0.2% around 100k: an at-the-money strike is about 50/50.
  const bars = { BTC: Array.from({ length: 2000 }, (_, i) => ({ t: i * H, c: 100_000 * (1 + (i % 2 === 0 ? 0.002 : -0.002)) })) };
  const sample = (ticker: string, floor: number, result: "yes" | "no", ask: number, bid: number, later?: [number, number]): SettledSample => ({
    ticker,
    asset: "BTC",
    spec: { strikeType: "greater", floor, cap: null },
    closeMs: close,
    result,
    feeMultiplier: 1,
    quotes: [[close - 2 * H, bid, ask], ...(later ? [[close - H, later[0], later[1]] as const] : [])],
  });
  it("enters at the quote two hours before the close and settles on Kalshi's result", () => {
    const bt = backtestEventEdge([sample("A", 99_000, "yes", 0.5, 0.48), sample("B", 99_000, "no", 0.5, 0.48)], bars, P);
    expect(bt.trades).toHaveLength(2);
    const [a, b] = bt.trades;
    expect(a!.side).toBe("yes");
    expect(a!.pnlUsd).toBeCloseTo(a!.contracts - a!.costUsd, 4);
    expect(b!.pnlUsd).toBeCloseTo(-b!.costUsd, 4);
    expect(bt.brierModel).not.toBeNull();
  });
  it("uses only candles that had closed before the entry (no look-ahead)", () => {
    const spiky = { BTC: bars.BTC.map((b) => (b.t >= close - 2 * H ? { ...b, c: 200_000 } : b)) };
    const a = backtestEventEdge([sample("A", 99_000, "yes", 0.5, 0.48)], bars, P);
    const b = backtestEventEdge([sample("A", 99_000, "yes", 0.5, 0.48)], spiky, P);
    expect(b.trades).toEqual(a.trades);
  });
  it("never stops out: a contract is held to settlement and loses at most its premium; the daily cap limits spend", () => {
    const s = sample("A", 99_000, "no", 0.5, 0.48, [0.2, 0.22]);
    const held = backtestEventEdge([s], bars, P).trades[0]!;
    expect(held.exit).toBe("settled");
    expect(held.pnlUsd).toBeCloseTo(-held.costUsd, 4);
    const many = Array.from({ length: 10 }, (_, i) => sample(`M${i}`, 99_000, "yes", 0.5, 0.48));
    const spent = backtestEventEdge(many, bars, P).trades.reduce((x, t) => x + t.costUsd, 0);
    expect(spent).toBeLessThanOrEqual(24);
  });
});

describe("history helpers", () => {
  it("builds Kalshi's daily 5pm event ticker", () => {
    expect(dailyEventTicker("KXBTCD", new Date(Date.UTC(2026, 9, 20)))).toBe("KXBTCD-26OCT2017");
    expect(dailyEventTicker("KXETHD", new Date(Date.UTC(2025, 0, 2)))).toBe("KXETHD-25JAN0217");
  });
  it("keeps at most N strikes within the band around the reference price", () => {
    const m = Array.from({ length: 80 }, (_, i) => ({ strike: 90_000 + i * 250 }));
    const near = nearStrikes(m, 100_000, 3, 8);
    expect(near).toHaveLength(8);
    expect(near.every((x) => Math.abs(x.strike / 100_000 - 1) <= 0.03)).toBe(true);
  });
});
