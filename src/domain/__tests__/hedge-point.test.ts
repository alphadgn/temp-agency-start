import { describe, expect, it } from "vitest";
import {
  INITIAL_MACHINE,
  afterClose,
  breakevenPrice,
  buildExitPlan,
  claimBar,
  dailyLossBlock,
  decideHedgeExit,
  flowLevelIndex,
  flowLevels,
  hedgeDefaults,
  hedgeRules,
  isHedgeExitParams,
  parseHedgeParams,
  partialFillStep,
  planHedgeEntry,
  readHedgeParams,
  revalidateFill,
  selectLevel,
  shortsPermitted,
  sizeHedge,
  stepBar,
  type BarContext,
  type HedgeMachine,
  type HedgeParams,
  type Signal,
} from "@/domain/hedge-point";
import { atrWilder, atrWilderSeries, fillGaps, flowImbalance, foldTradesIntoBars, parseSidedTrades, relativeVolume, type FlowBar } from "@/domain/order-flow";
import { basisBps, black76Gamma, computeGex, dealerFeedCurrency, parseOptionName } from "@/domain/dealer-gamma";
import { simulateHedge } from "@/domain/hedge-point-backtest";
import { isRuleExitParams } from "@/domain/exits";
import { strategyKindOf } from "@/domain/pullback";
import { pageForStrategy, strategiesFor } from "@/domain/strategy-sources";

const P = (over: Partial<HedgeParams> = {}): HedgeParams => ({ ...hedgeDefaults("full", "kraken"), ...over });
const bar = (t: number, o: number, h: number, l: number, c: number, buy = 0, sell = 0): FlowBar => ({ t: t * 60_000, o, h, l, c, buyNotional: buy, sellNotional: sell, trades: buy + sell > 0 ? 1 : 0 });
const ctx = (b: FlowBar, over: Partial<BarContext> = {}): BarContext => ({
  bar: b, prevClose: 101, atr: 2, f: 0.3, rv: 1.5, levels: [{ price: 100, kind: "strike" }, { price: 104, kind: "call_wall" }], regime: "positive", blockers: [], positionOpen: false, ...over,
});

describe("positive-gamma reversal (long)", () => {
  it("arms within 0.25 ATR of support, enters on the reclaim bar with flow, stop = setupLow − 0.25 ATR", () => {
    const p = P();
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), p, false);
    expect(a.machine.state).toBe("armed");
    expect(a.signal).toBeNull();
    const b = stepBar(a.machine, ctx(bar(2, 100.8, 101, 99.4, 100.5), { prevClose: 101 }), p, false);
    expect(b.signal).not.toBeNull();
    expect(b.signal!.kind).toBe("reversal");
    expect(b.signal!.side).toBe("long");
    expect(b.signal!.structureStop).toBeCloseTo(99.4 - 0.25 * 2);
    expect(b.machine.state).toBe("entry_pending");
  });

  it("does not enter without flow confirmation", () => {
    const p = P();
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101)), p, false);
    const b = stepBar(a.machine, ctx(bar(2, 100.8, 101, 99.4, 100.5), { f: 0.1 }), p, false);
    expect(b.signal).toBeNull();
    expect(b.machine.state).toBe("armed");
  });

  it("cancels on expiry and on invalidation", () => {
    const p = P({ setup_expiry_bars: 1 });
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), p, false);
    const b = stepBar(a.machine, ctx(bar(2, 101, 101.2, 100.6, 101), { f: 0.1 }), p, false);
    const c = stepBar(b.machine, ctx(bar(3, 101, 101.2, 100.6, 101), { f: 0.1 }), p, false);
    expect(c.machine.state).toBe("cancelled");
    expect(c.note).toMatch(/expired/);
    const d = stepBar(a.machine, ctx(bar(2, 100, 100, 98.5, 98.8)), P(), false);
    expect(d.machine.state).toBe("cancelled");
    expect(d.note).toMatch(/invalidated/);
  });
});

describe("negative-gamma breakout then retest", () => {
  const levels = [{ price: 100, kind: "strike" }, { price: 95, kind: "put_wall" }, { price: 110, kind: "call_wall" }];
  it("never enters on the breakout bar; enters on a later retest bar; stop = min(L, retest low) − 0.25 ATR", () => {
    const p = P();
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 99.9, 100.7, 99.8, 100.6), { prevClose: 99.9, regime: "negative", levels }), p, false);
    expect(a.signal).toBeNull();
    expect(a.machine.state).toBe("armed");
    expect(a.machine.setup!.kind).toBe("breakout");
    const b = stepBar(a.machine, ctx(bar(2, 100.6, 101, 100.3, 100.8), { prevClose: 100.6, regime: "negative", levels, f: 0.25, rv: 1.3 }), p, false);
    expect(b.signal).not.toBeNull();
    expect(b.signal!.kind).toBe("breakout");
    expect(b.signal!.structureStop).toBeCloseTo(Math.min(100, 100.3) - 0.5);
  });
});

describe("short gating", () => {
  it("shorts only on the paper Kalshi listing after the acknowledgments", () => {
    expect(shortsPermitted(P({ venue: "kraken" }), "paper")).toBe(false);
    const k = { ...hedgeDefaults("full", "kalshi"), direction: "long_short" as const, shorts_acknowledged_at: "2026-10-20T00:00:00Z" };
    expect(shortsPermitted(k, "paper")).toBe(true);
    expect(shortsPermitted(k, "live")).toBe(false);
    expect(shortsPermitted({ ...k, shorts_acknowledged_at: null }, "paper")).toBe(false);
    expect(parseHedgeParams({ ...hedgeDefaults("full", "kraken"), direction: "long_short", shorts_acknowledged_at: "x" }).ok).toBe(false);
  });
  it("a resistance reversal is a short only when shorts are permitted", () => {
    const c = ctx(bar(1, 103.5, 104.2, 103.4, 103.6, 10, 40), { prevClose: 103.5, levels: [{ price: 104, kind: "call_wall" }], f: -0.3 });
    expect(stepBar(INITIAL_MACHINE, c, P(), false).machine.setup).toBeNull();
    const s = stepBar(INITIAL_MACHINE, c, P(), true);
    expect(s.signal?.side ?? s.machine.setup?.side).toBe("short");
  });
});

describe("refusal on unknown or stale gamma", () => {
  it("neutral or unknown gamma: no new Full-mode entries", () => {
    for (const regime of ["neutral", "unknown"] as const) {
      const r = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 99.4, 100.5), { regime }), P(), false);
      expect(r.signal).toBeNull();
      expect(r.machine.state).toBe("blocked");
    }
  });
  it("a stale feed cancels an armed setup", () => {
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), P(), false);
    const b = stepBar(a.machine, ctx(bar(2, 100.8, 101, 99.4, 100.5), { blockers: ["dealer feed stale (90s old > 60s)"] }), P(), false);
    expect(b.signal).toBeNull();
    expect(b.machine.setup).toBeNull();
    expect(b.note).toMatch(/cancelled: dealer feed stale/);
  });
  it("a regime change cancels an armed setup", () => {
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), P(), false);
    const b = stepBar(a.machine, ctx(bar(2, 100.8, 101, 99.4, 100.5), { regime: "negative" }), P(), false);
    expect(b.machine.state).toBe("cancelled");
    expect(b.note).toMatch(/regime changed/);
  });
});

describe("explicit flow-only mode", () => {
  it("is its own variant; a Full strategy never reads as flow-only; SOL has no options feed", () => {
    expect(hedgeDefaults("flow", "kraken").variant).toBe("flow");
    expect(readHedgeParams(hedgeDefaults("full", "kraken"))!.variant).toBe("full");
    expect(parseHedgeParams({ venue: "kraken" }).ok).toBe(false);
    expect(dealerFeedCurrency("SOL")).toBeNull();
    expect(dealerFeedCurrency("BTC")).toBe("BTC");
  });
  it("levels: prior UTC day high/low and prior 20 bars, signal bar excluded (no look-ahead)", () => {
    const day = 1440;
    const bars: FlowBar[] = [];
    for (let i = 0; i < 30; i++) bars.push(bar(day - 30 + i, 100, 101 + (i === 5 ? 9 : 0), 99 - (i === 6 ? 9 : 0), 100));
    for (let i = 0; i < 25; i++) bars.push(bar(day + i, 100, 102, 98, 100));
    bars.push(bar(day + 25, 100, 200, 1, 100)); // the signal bar: never a level for itself
    const i = bars.length - 1;
    const lv = flowLevels(bars, i, 20);
    expect(lv.find((l) => l.kind === "prior_day_high")!.price).toBe(110);
    expect(lv.find((l) => l.kind === "prior_day_low")!.price).toBe(90);
    expect(lv.find((l) => l.kind === "prior_20_bar_high")!.price).toBe(102);
    expect(lv.find((l) => l.kind === "prior_20_bar_low")!.price).toBe(98);
    expect(flowLevelIndex(bars, 20)(i)).toEqual(lv);
  });
  it("level selection: nearest to the previous close, ties to the lower price", () => {
    const lv = [{ price: 99, kind: "a" }, { price: 101, kind: "b" }];
    expect(selectLevel(lv, 100, "any")!.price).toBe(99);
    expect(selectLevel(lv, 100, "resistance")!.price).toBe(101);
    expect(selectLevel(lv, 100, "support")!.price).toBe(99);
  });
});

describe("no fake flow from OHLCV only", () => {
  it("a candle without aggressor data has no F and no RV", () => {
    const candle = { t: 0, o: 1, h: 2, l: 0.5, c: 1.5, v: 100 };
    expect(flowImbalance(candle as never)).toBeNull();
    expect(relativeVolume(Array.from({ length: 21 }, (_, i) => ({ t: i, o: 1, h: 1, l: 1, c: 1 })))).toBeNull();
    expect(flowImbalance(bar(0, 1, 1, 1, 1, 0, 0))).toBeNull(); // zero denominator = unavailable, not 0
    expect(flowImbalance(bar(0, 1, 1, 1, 1, 30, 10))).toBeCloseTo(0.5);
  });
  it("unavailable flow never confirms an entry", () => {
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), P(), false);
    const b = stepBar(a.machine, ctx(bar(2, 100.8, 101, 99.4, 100.5), { f: null }), P(), false);
    expect(b.signal).toBeNull();
  });
  it("parses only Kraken trades that carry a side and a trade id", () => {
    const t = parseSidedTrades([["100", "1", 1700000000.1, "b", "l", "", 5], ["100", "1", 1700000001, "x", "l", "", 6], ["100", "1", 1700000002]]);
    expect(t).toHaveLength(1);
    expect(t[0]!.side).toBe("b");
  });
});

describe("invalid parameters", () => {
  const d = hedgeDefaults("full", "kraken");
  it.each([
    ["unknown field", { ...d, foo: 1 }],
    ["partial fractions must sum to 1", { ...d, partial_first_fraction: 0.6, partial_second_fraction: 0.6 }],
    ["not positive", { ...d, flow_threshold: -0.2 }],
    ["not finite", { ...d, min_rv: Number.NaN }],
    ["risk above the daily ceiling", { ...d, risk_per_trade_pct: 1.5, daily_loss_pct: 1 }],
    ["daily cap below stake", { ...d, daily_cap_usd: 10, max_stake_usd: 25 }],
    ["fewer than 50 bars", { ...d, min_bars: 20 }],
  ])("%s is rejected", (_n, v) => {
    expect(parseHedgeParams(v).ok).toBe(false);
  });
  it("the defaults validate and match the spec's initial values", () => {
    expect(d.atr_period).toBe(14);
    expect(d.level_proximity_atr).toBe(0.25);
    expect(d.break_buffer_atr).toBe(0.1);
    expect(d.flow_threshold).toBe(0.2);
    expect(d.min_rv).toBe(1.2);
    expect(d.max_spread_bps).toBe(20);
    expect(d.market_data_age_s).toBe(5);
    expect(d.dealer_feed_age_s).toBe(60);
    expect(d.setup_expiry_bars).toBe(5);
    expect(d.stop_buffer_atr).toBe(0.25);
    expect(d.min_rr).toBe(2);
    expect(d.target_r).toBe(2);
    expect(d.breakeven_enabled).toBe(false);
    expect(d.trailing_enabled).toBe(false);
    expect(d.risk_per_trade_pct).toBe(0.25);
    expect(d.max_open_positions).toBe(1);
    expect(d.daily_loss_pct).toBe(1);
    expect(d.max_hold_minutes).toBe(60);
    expect(d.cooldown_bars).toBe(5);
    expect(d.direction).toBe("long_only");
  });
});

const SIG: Signal = { kind: "reversal", side: "long", level: 100, levelKind: "strike", atr: 2, structureStop: 98.9, barT: 0, close: 100.5, regime: "positive", f: 0.3, rv: 1.5, trigger: "t" };

describe("stop and target formulas", () => {
  const q = { bid: 100.49, ask: 100.51, ageMs: 0 };
  it("single 2R: T = E + 2R from the structure stop", () => {
    const r = planHedgeEntry({ signal: SIG, quote: q, params: P(), levels: [{ price: 100, kind: "s" }] });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.entry).toBe(100.51);
    expect(r.r).toBeCloseTo(1.61);
    expect(r.target).toBeCloseTo(100.51 + 2 * 1.61);
  });
  it("ATR-only and fixed % stops; fixed % and partial targets", () => {
    const atr = planHedgeEntry({ signal: SIG, quote: q, params: P({ stop_method: "atr" }), levels: [] });
    expect(atr.ok && atr.stop).toBeCloseTo(100.51 - 2);
    const fixed = planHedgeEntry({ signal: SIG, quote: q, params: P({ stop_method: "fixed_pct", take_profit: "fixed_pct", fixed_target_pct: 2.5, fixed_stop_pct: 1 }), levels: [] });
    expect(fixed.ok && fixed.stop).toBeCloseTo(100.51 * 0.99);
    expect(fixed.ok && fixed.target).toBeCloseTo(100.51 * 1.025);
    const partial = planHedgeEntry({ signal: SIG, quote: q, params: P({ take_profit: "partial" }), levels: [] });
    expect(partial.ok && partial.firstTarget).toBeCloseTo(100.51 + 1.61);
    expect(partial.ok && partial.target).toBeCloseTo(100.51 + 2 * 1.61);
  });
  it("rejects an opposing level before the target, a stale quote, a wide spread and a price that ran", () => {
    expect(planHedgeEntry({ signal: SIG, quote: q, params: P(), levels: [{ price: 103, kind: "call_wall" }] })).toMatchObject({ ok: false, reason: expect.stringMatching(/opposing level/) });
    expect(planHedgeEntry({ signal: SIG, quote: { ...q, ageMs: 6000 }, params: P(), levels: [] })).toMatchObject({ ok: false, reason: expect.stringMatching(/old/) });
    expect(planHedgeEntry({ signal: SIG, quote: { bid: 100, ask: 100.5, ageMs: 0 }, params: P(), levels: [] })).toMatchObject({ ok: false, reason: expect.stringMatching(/spread/) });
    expect(planHedgeEntry({ signal: SIG, quote: { bid: 100.69, ask: 100.7, ageMs: 0 }, params: P(), levels: [] })).toMatchObject({ ok: false, reason: expect.stringMatching(/not chasing/) });
  });
});

describe("fill revalidation", () => {
  it("rechecks R:R and opposing levels from the real fill", () => {
    const ok = revalidateFill({ side: "long", fill: 100.52, stop: 98.9, params: P(), levels: [{ price: 104, kind: "w" }], ownLevel: 100 });
    expect(ok.ok).toBe(true);
    const bad = revalidateFill({ side: "long", fill: 101.2, stop: 98.9, params: P(), levels: [{ price: 104, kind: "w" }], ownLevel: 100 });
    expect(bad.ok).toBe(false);
    const through = revalidateFill({ side: "long", fill: 98.8, stop: 98.9, params: P(), levels: [], ownLevel: 100 });
    expect(through.ok).toBe(false);
  });
  it("a failed recheck closes the position at the next check", () => {
    const plan = { ...buildExitPlan({ params: P(), signal: SIG, plan: { ok: true, entry: 100.5, stop: 98.9, target: 103.7, r: 1.6, rr: 2, spreadBps: 2, firstTarget: null }, levels: [], feeRate: 0.004, lotDecimals: 8 }), revalidation: "failed" as const, revalidation_note: "x" };
    const a = decideHedgeExit({ plan, position: pos(), candles: [{ t: 60_000, o: 100.5, h: 100.6, l: 100.4, c: 100.5 }], now: 120_000, orderMin: 0 });
    expect(a.kind).toBe("sell_all");
    expect(a.kind === "sell_all" && a.reason).toBe("revalidation");
  });
});

describe("fees and sizing", () => {
  it("per-unit loss = stop distance + both fees + slippage; qty rounded down", () => {
    const s = sizeHedge({ equityUsd: 10_000, riskPct: 0.25, entry: 100, stop: 99, feeRate: 0.004, slippageBps: 10, lotDecimals: 4, orderMin: 0.0001, freeCashUsd: null, maxStakeUsd: 1e9, dailyCapLeftUsd: 1e9, riskBudgetLeftUsd: null });
    expect(s.perUnitLossUsd).toBeCloseTo(1 + 0.004 * 199 + 0.001 * 199);
    expect(s.qty).toBe(12.5313);
    expect(s.bindingLimit).toBe("risk per trade");
  });
  it("breakeven price covers both fees and slippage", () => {
    expect(breakevenPrice(100, { fee_rate: 0.004, slippage_bps: 10 }, true)).toBeCloseTo(100.9);
    expect(breakevenPrice(100, { fee_rate: 0.004, slippage_bps: 10 }, false)).toBeCloseTo(99.1);
  });
});

describe("account caps", () => {
  const base = { equityUsd: 10_000, riskPct: 0.25, entry: 100, stop: 99, feeRate: 0.004, slippageBps: 10, lotDecimals: 4, orderMin: 0.0001, maxStakeUsd: 1e9, dailyCapLeftUsd: 1e9 };
  it("clamps by stake cap, free cash, daily cap and the account risk budget", () => {
    expect(sizeHedge({ ...base, maxStakeUsd: 25, freeCashUsd: null, riskBudgetLeftUsd: null })).toMatchObject({ qty: 0.25, bindingLimit: "stake cap" });
    expect(sizeHedge({ ...base, freeCashUsd: 50, riskBudgetLeftUsd: null }).bindingLimit).toBe("free cash");
    expect(sizeHedge({ ...base, dailyCapLeftUsd: 30, freeCashUsd: null, riskBudgetLeftUsd: null }).qty).toBe(0.3);
    expect(sizeHedge({ ...base, freeCashUsd: null, riskBudgetLeftUsd: 2 }).bindingLimit).toBe("account risk budget");
  });
  it("below the venue minimum is refused, never rounded up", () => {
    const s = sizeHedge({ ...base, maxStakeUsd: 0.4, orderMin: 0.005, freeCashUsd: null, riskBudgetLeftUsd: null });
    expect(s.ok).toBe(false);
    expect(s.qty).toBe(0.004);
    expect(s.reason).toMatch(/never rounded up/);
  });
  it("the daily strategy loss ceiling blocks entries at 1% of equity", () => {
    expect(dailyLossBlock(-99, 10_000, 1)).toBeNull();
    expect(dailyLossBlock(-100, 10_000, 1)).toMatch(/daily loss ceiling/);
  });
  it("its caps reach the shared rule checker as spot rules", () => {
    const rules = hedgeRules(P({ max_stake_usd: 12, daily_cap_usd: 40 }));
    expect(rules.map((r) => r.asset)).toEqual(["BTC", "ETH", "SOL"]);
    expect(rules[0]!.max_stake_usd).toBe(12);
    expect(rules[0]!.daily_cap_usd).toBe(40);
    expect(rules[0]!.rsi_buy_below).toBe(0);
  });
});

describe("duplicate-worker idempotency", () => {
  it("a bar already processed changes nothing", () => {
    const a = stepBar(INITIAL_MACHINE, ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), P(), false);
    const again = stepBar(a.machine, ctx(bar(1, 101, 101.2, 99, 100.5)), P(), false);
    expect(again.machine).toBe(a.machine);
    expect(again.signal).toBeNull();
  });
  it("two workers that read the same state: only the first claim wins", () => {
    let stored: number | null = 60_000;
    const read = stored;
    const w1 = claimBar(stored, read, 120_000);
    if (w1) stored = 120_000;
    const w2 = claimBar(stored, read, 120_000);
    expect([w1, w2]).toEqual([true, false]);
  });
  it("re-reading a Trades page never counts a trade twice", () => {
    const trades = parseSidedTrades([["100", "1", 60, "b", "l", "", 1], ["101", "2", 61, "s", "l", "", 2]]);
    const first = foldTradesIntoBars(new Map(), trades);
    const stored = new Map(first.map((b) => [b.t, b]));
    expect(foldTradesIntoBars(stored, trades)).toEqual([]);
    expect(first[0]!.buyNotional).toBe(100);
    expect(first[0]!.sellNotional).toBe(202);
  });
});

const pos = (over: Partial<import("@/domain/exits").PositionState> = {}) => ({ openedQty: 1, remainingQty: 1, entry: 100.5, stop: 98.9, target: 103.7, lastBreakoutHigh: null, trimsDone: 0, openedAt: 30_000, ...over });

describe("partial fills and partial targets", () => {
  it("protects whatever has filled beyond what is protected", () => {
    expect(partialFillStep({ filledQty: 0.4, protectedQty: 0 })).toEqual({ protect: true, qty: 0.4 });
    expect(partialFillStep({ filledQty: 1, protectedQty: 0.4 })).toEqual({ protect: true, qty: 1 });
    expect(partialFillStep({ filledQty: 1, protectedQty: 1 })).toEqual({ protect: false, qty: 1 });
  });
  it("partial take-profit: 50% at 1R, stop to cost-adjusted breakeven when enabled", () => {
    const p = P({ take_profit: "partial", breakeven_enabled: true });
    const plan = { ...buildExitPlan({ params: p, signal: SIG, plan: { ok: true, entry: 100.5, stop: 98.9, target: 103.7, r: 1.6, rr: 2, spreadBps: 2, firstTarget: 102.1 }, levels: [], feeRate: 0.004, lotDecimals: 8 }), revalidation: "ok" as const };
    const a = decideHedgeExit({ plan, position: pos(), candles: [{ t: 60_000, o: 101, h: 102.2, l: 100.9, c: 102 }], now: 120_000, orderMin: 0.0001 });
    expect(a.kind).toBe("trim");
    if (a.kind !== "trim") return;
    expect(a.qty).toBe(0.5);
    expect(a.price).toBe(102.1);
    expect(a.newStop).toBeCloseTo(breakevenPrice(100.5, plan, true));
  });
});

describe("restart recovery", () => {
  it("continuing from stored state gives the same result as an uninterrupted run", () => {
    const p = P();
    const seq = [ctx(bar(1, 101, 101.2, 100.3, 101), { f: 0.1 }), ctx(bar(2, 101, 101.1, 100.4, 100.9), { f: 0.1 }), ctx(bar(3, 100.8, 101, 99.4, 100.5))];
    let m: HedgeMachine = INITIAL_MACHINE;
    const straight = seq.map((c) => { const r = stepBar(m, c, p, false); m = r.machine; return r.signal; });
    let m2: HedgeMachine = INITIAL_MACHINE;
    m2 = stepBar(m2, seq[0]!, p, false).machine;
    m2 = JSON.parse(JSON.stringify(m2)) as HedgeMachine; // stored and read back after a restart
    const rest = seq.slice(1).map((c) => { const r = stepBar(m2, c, p, false); m2 = r.machine; return r.signal; });
    expect([straight[0], ...rest]).toEqual(straight);
    expect(m2).toEqual(m);
  });
  it("cooldown after a close", () => {
    const m = afterClose(INITIAL_MACHINE, 10 * 60_000 + 5_000, P());
    const r = stepBar(m, ctx(bar(12, 101, 101.2, 99.4, 100.5)), P(), false);
    expect(r.machine.state).toBe("cooldown");
  });
});

describe("stale data vs existing protection", () => {
  it("an open position stays open and keeps its stop when the feed goes stale", () => {
    const r = stepBar({ ...INITIAL_MACHINE, state: "open" }, ctx(bar(5, 100, 100, 100, 100), { positionOpen: true, blockers: ["dealer feed stale"] }), P(), false);
    expect(r.machine.state).toBe("open");
    const plan = { ...buildExitPlan({ params: P(), signal: SIG, plan: { ok: true, entry: 100.5, stop: 98.9, target: 103.7, r: 1.6, rr: 2, spreadBps: 2, firstTarget: null }, levels: [], feeRate: 0.004, lotDecimals: 8 }), revalidation: "ok" as const };
    const a = decideHedgeExit({ plan, position: pos(), candles: [{ t: 60_000, o: 99.5, h: 99.6, l: 98.8, c: 99 }], now: 120_000, orderMin: 0 });
    expect(a).toMatchObject({ kind: "sell_all", reason: "stop", price: 98.9 });
  });
});

describe("the stop-first ambiguous candle", () => {
  it("a candle touching both stop and target is a stop, labelled", () => {
    const plan = { ...buildExitPlan({ params: P(), signal: SIG, plan: { ok: true, entry: 100.5, stop: 98.9, target: 103.7, r: 1.6, rr: 2, spreadBps: 2, firstTarget: null }, levels: [], feeRate: 0.004, lotDecimals: 8 }), revalidation: "ok" as const };
    const a = decideHedgeExit({ plan, position: pos(), candles: [{ t: 60_000, o: 100, h: 104, l: 98, c: 101 }], now: 120_000, orderMin: 0 });
    expect(a.kind === "sell_all" && a.reason).toBe("stop");
    expect(a.detail).toMatch(/ambiguous/);
  });
  it("max hold exits at 60 minutes", () => {
    const plan = { ...buildExitPlan({ params: P(), signal: SIG, plan: { ok: true, entry: 100.5, stop: 98.9, target: 103.7, r: 1.6, rr: 2, spreadBps: 2, firstTarget: null }, levels: [], feeRate: 0.004, lotDecimals: 8 }), revalidation: "ok" as const };
    const a = decideHedgeExit({ plan, position: pos({ openedAt: 0 }), candles: [{ t: 59 * 60_000, o: 101, h: 101.2, l: 100.8, c: 101 }], now: 60 * 60_000, orderMin: 0 });
    expect(a.kind === "sell_all" && a.reason).toBe("max_hold");
  });
});

describe("version isolation", () => {
  it("an open position keeps the exit plan of the version it entered on", () => {
    const v1 = P({ max_hold_minutes: 60, version: 1 });
    const plan = { ...buildExitPlan({ params: v1, signal: SIG, plan: { ok: true, entry: 100.5, stop: 98.9, target: 103.7, r: 1.6, rr: 2, spreadBps: 2, firstTarget: null }, levels: [], feeRate: 0.004, lotDecimals: 8 }), revalidation: "ok" as const };
    const stored = JSON.parse(JSON.stringify(plan));
    // The holder saves version 2 with a 5-minute max hold: the stored plan is unchanged.
    const v2 = P({ max_hold_minutes: 5, version: 2 });
    expect(v2.version).toBe(2);
    expect(stored.params.version).toBe(1);
    const a = decideHedgeExit({ plan: stored, position: pos({ openedAt: 0 }), candles: [{ t: 9 * 60_000, o: 101, h: 101.2, l: 100.8, c: 101 }], now: 10 * 60_000, orderMin: 0 });
    expect(a.kind).toBe("hold");
  });
});

describe("unchanged behaviour for unselected strategies", () => {
  it("other kinds and their exit params are untouched", () => {
    expect(strategyKindOf("reentry")).toBe("reentry");
    expect(strategyKindOf("pullback")).toBe("pullback");
    expect(strategyKindOf("short")).toBe("short");
    expect(strategyKindOf("unknown")).toBe("reentry");
    expect(strategyKindOf("hedge_point")).toBe("hedge_point");
    expect(isHedgeExitParams({ kind: "rule_exits" })).toBe(false);
    expect(isRuleExitParams({ kind: "hedge_exits" })).toBe(false);
    expect(pageForStrategy({ source: "house", kind: "reentry" })).toEqual({ venue: "kraken", category: "crypto" });
  });
  it("menu placement: Kraken (API) · Crypto (live-able, long only) and Kalshi CLI · Crypto (paper)", () => {
    expect(strategiesFor("kraken", "crypto").map((s) => s.id)).toEqual(["kraken", "short", "the-hedge-point", "the-hedge-point-flow"]);
    expect(strategiesFor("kalshi", "crypto").filter((s) => s.template === "hedge").map((s) => s.hedge)).toEqual([{ variant: "full", venue: "kalshi" }, { variant: "flow", venue: "kalshi" }]);
    expect(pageForStrategy({ source: "house", kind: "hedge_point", hedge: { variant: "flow", venue: "kalshi" } })).toEqual({ venue: "kalshi", category: "crypto", hash: "the-hedge-point-flow" });
  });
});

describe("indicators", () => {
  it("Wilder ATR seeded with the mean of the first 14 true ranges", () => {
    const bars = Array.from({ length: 16 }, (_, i) => ({ h: 10 + i + 1, l: 10 + i, c: 10 + i + 0.5 }));
    const s = atrWilderSeries(bars, 14);
    expect(s[12]).toBeNull();
    // TR0 = 1; TR1..13 = max(1, |h − prevC| = 1.5) = 1.5 → seed (1 + 13 × 1.5) / 14
    expect(s[13]).toBeCloseTo((1 + 13 * 1.5) / 14);
    expect(s[14]).toBeCloseTo((s[13]! * 13 + 1.5) / 14);
    expect(atrWilder(bars, 14)).toBe(s.at(-1));
  });
  it("RV = last notional ÷ mean of the previous 20; quiet minutes become flat bars with no flow", () => {
    const bars = [...Array.from({ length: 20 }, (_, i) => bar(i, 1, 1, 1, 1, 50, 50)), bar(20, 1, 1, 1, 1, 150, 150)];
    expect(relativeVolume(bars, 20)).toBeCloseTo(3);
    const g = fillGaps([bar(0, 1, 1, 1, 1, 5, 5), bar(3, 2, 2, 2, 2, 5, 5)]);
    expect(g).toHaveLength(4);
    expect(flowImbalance(g[1]!)).toBeNull();
  });
});

describe("estimated dealer gamma", () => {
  const now = Date.UTC(2026, 9, 21, 12);
  const opts = [
    { instrument: "BTC-27NOV26-70000-P", openInterest: 500, markIv: 50, underlyingPrice: 75_000 },
    { instrument: "BTC-27NOV26-80000-C", openInterest: 800, markIv: 50, underlyingPrice: 75_000 },
    { instrument: "BTC-27NOV26-75000-C", openInterest: 100, markIv: 50, underlyingPrice: 75_000 },
  ];
  it("parses Deribit names and prices Black-76 gamma", () => {
    expect(parseOptionName("BTC-27NOV26-73000-P")).toEqual({ currency: "BTC", expiryMs: Date.UTC(2026, 10, 27, 8), strike: 73000, type: "put" });
    expect(black76Gamma(75_000, 75_000, 0.1, 0.5)!).toBeGreaterThan(0);
  });
  it("standard convention: calls negative, puts positive; walls and regime", () => {
    const g = computeGex({ options: opts, indexPrice: 75_000, nowMs: now, convention: "dealer_short_calls_long_puts", neutralBandPct: 10, topStrikes: 3 });
    expect(g.strikes.find((s) => s.strike === 70_000)!.net).toBeGreaterThan(0);
    expect(g.strikes.find((s) => s.strike === 80_000)!.net).toBeLessThan(0);
    expect(g.putWall).toBe(70_000);
    expect(g.callWall).toBe(80_000);
    expect(["positive", "negative", "neutral"]).toContain(g.regime);
    expect(String(g.method["convention"])).toMatch(/ASSUMPTION/);
    const flipped = computeGex({ options: opts, indexPrice: 75_000, nowMs: now, convention: "dealer_long_calls_short_puts", neutralBandPct: 10, topStrikes: 3 });
    expect(flipped.totalGex).toBeCloseTo(-g.totalGex);
  });
  it("no options = unknown regime; a wide basis is measured", () => {
    expect(computeGex({ options: [], indexPrice: 75_000, nowMs: now, convention: "dealer_short_calls_long_puts", neutralBandPct: 10, topStrikes: 3 }).regime).toBe("unknown");
    expect(basisBps(75_150, 75_000)).toBeCloseTo(20);
  });
});

describe("backtest", () => {
  it("full mode without stored snapshots never trades and counts the gap", () => {
    const bars = Array.from({ length: 120 }, (_, i) => bar(i, 100, 100.5, 99.5, 100, 50, 50));
    const r = simulateHedge({ pair: "XBT/USDC", bars, params: P(), feeRate: 0.004, gammaAt: () => null });
    expect(r.trades).toHaveLength(0);
    expect(r.barsWithoutGamma).toBeGreaterThan(0);
  });
  it("flow-only runs over aggressor bars and books stop-first ambiguous candles as stops", () => {
    const bars: FlowBar[] = [];
    for (let i = 0; i < 60; i++) bars.push(bar(i, 100, 101, 99.6, 100 + (i % 2 ? 0.1 : -0.1), 50, 50));
    // A reclaim of the prior 20-bar low with strong buying, then a wide candle through both stop and target.
    bars.push(bar(60, 99.8, 100.1, 99.3, 99.9, 50, 50));
    bars.push(bar(61, 99.9, 100.4, 99.2, 100.2, 400, 50));
    bars.push(bar(62, 100.25, 110, 90, 100, 50, 50));
    for (let i = 63; i < 80; i++) bars.push(bar(i, 100, 100.2, 99.8, 100, 50, 50));
    const r = simulateHedge({ pair: "XBT/USDC", bars, params: { ...hedgeDefaults("flow", "kraken"), flow_setups: "reversal", min_rr: 0.5, target_r: 0.5 }, feeRate: 0.004 });
    expect(r.trades).toHaveLength(1);
    expect(r.trades[0]!.reason).toBe("stop");
    expect(r.trades[0]!.ambiguous).toBe(true);
    expect(r.trades[0]!.pnlUsd).toBeLessThan(0);
  });
});
