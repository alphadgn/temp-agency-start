import { describe, expect, it } from "vitest";
import { applyFill, type LotBook } from "@/domain/fills";
import { decideShortExit, ruleExitParamsOf, shortExitLevels, shortUnrealisedUsd, type PositionState } from "@/domain/exits";
import { evaluateShortEntry, SHORT_DEFAULTS, SHORT_PAPER_ONLY_REASON, shortRealisedUsd, shortVolume } from "@/domain/short";
import { valueBook } from "@/domain/performance";
import { goLiveBlockers, type GoLiveFacts } from "@/domain/go-live";
import { STRATEGY_SOURCES, pageForStrategy } from "@/domain/strategy-sources";

const params = ruleExitParamsOf({ stop_loss_pct: 5, take_profit_pct: 3, trailing_stop_pct: null, max_hold_hours: null }, null);
const pos = (over: Partial<PositionState> = {}): PositionState => ({
  openedQty: 1, remainingQty: 1, entry: 100, stop: 105, target: 97, lastBreakoutHigh: null, trimsDone: 0, openedAt: 0, ...over,
});
const candle = (h: number, l: number, c = (h + l) / 2) => ({ t: 0, o: c, h, l, c, v: 1 });

describe("paper short levels", () => {
  it("stop sits above the entry and take-profit below it", () => {
    const lv = shortExitLevels(100, params);
    expect(lv.stop).toBeCloseTo(105, 9);
    expect(lv.target).toBeCloseTo(97, 9);
  });
});

describe("paper short exits", () => {
  it("covers at the stop when the high reaches it", () => {
    const a = decideShortExit({ position: pos(), candles: [candle(105.2, 101)], params, now: 1 });
    expect(a.kind).toBe("sell_all");
    expect(a.kind === "sell_all" && a.reason).toBe("stop");
  });
  it("covers at the take-profit when the low reaches it", () => {
    const a = decideShortExit({ position: pos(), candles: [candle(99, 96.5)], params, now: 1 });
    expect(a.kind === "sell_all" && a.reason).toBe("target");
  });
  it("holds between the stop and the target", () => {
    expect(decideShortExit({ position: pos(), candles: [candle(102, 98)], params, now: 1 }).kind).toBe("hold");
  });
  it("a trailing stop only moves down", () => {
    const trail = ruleExitParamsOf({ stop_loss_pct: 5, take_profit_pct: null, trailing_stop_pct: 2, max_hold_hours: null }, null);
    const down = decideShortExit({ position: pos({ target: null }), candles: [candle(99, 95)], params: trail, now: 1 });
    expect(down.kind).toBe("raise_stop");
    expect(down.kind === "raise_stop" && down.newStop).toBeCloseTo(95 * 1.02, 9);
    const up = decideShortExit({ position: pos({ target: null, stop: 96.9 }), candles: [candle(96.5, 96)], params: trail, now: 1 });
    expect(up.kind).toBe("hold");
  });
});

describe("paper short P&L", () => {
  it("FIFO: a short sold at 100 and covered at 97 realises the gap less both fees", () => {
    const book: LotBook = new Map();
    expect(applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "sell", size: 2, notionalUsd: 200, feeUsd: 0.8, position: "short" })).toBeNull();
    const r = applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "buy", size: 2, notionalUsd: 194, feeUsd: 0.776, position: "short" });
    expect(r).toBeCloseTo(200 - 0.8 - (194 + 0.776), 9);
  });
  it("a short covered higher loses money", () => {
    const book: LotBook = new Map();
    applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "sell", size: 1, notionalUsd: 100, feeUsd: 0, position: "short" });
    expect(applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "buy", size: 1, notionalUsd: 105, feeUsd: 0, position: "short" })).toBeCloseTo(-5, 9);
  });
  it("short lots never match long lots", () => {
    const book: LotBook = new Map();
    applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "buy", size: 1, notionalUsd: 100, feeUsd: 0 });
    applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "sell", size: 1, notionalUsd: 110, feeUsd: 0, position: "short" });
    expect(applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "sell", size: 1, notionalUsd: 120, feeUsd: 0 })).toBeCloseTo(20, 9);
  });
  it("an open short gains when the mark falls", () => {
    const book: LotBook = new Map();
    applyFill(book, { venue: "kraken", symbol: "ETH/USDC", side: "sell", size: 1, notionalUsd: 100, feeUsd: 0, position: "short" });
    const marks = new Map([["kraken:ETH/USDC", { source: "test", points: [{ atMs: 0, price: 90 }] }]]);
    expect(valueBook(book, marks, 1, 0, 1e9).unrealised).toBeCloseTo(10, 9);
    expect(shortUnrealisedUsd({ remainingQty: 1, entry: 100 }, 90, 0)).toBeCloseTo(10, 9);
    expect(shortUnrealisedUsd({ remainingQty: 1, entry: 100 }, null, 0)).toBeNull();
  });
  it("realised helper: proceeds minus cover cost with fees", () => {
    expect(shortRealisedUsd({ qty: 1, entry: 100, cover: 97, feeRate: 0 })).toBeCloseTo(3, 9);
  });
});

describe("paper short entry", () => {
  const base = { pairId: "ETH/USDC", ask: 101.05, params: SHORT_DEFAULTS, openShorts: 0, spentTodayUsd: 0, pairBusy: false };
  it("enters when the price is the entry % above the mean", () => {
    const e = evaluateShortEntry({ ...base, mean: 99, bid: 101, rsi: 50 });
    expect(e.trigger).toBe("premium");
    expect(e.pass).toBe(true);
  });
  it("or when RSI is at or above the level", () => {
    const e = evaluateShortEntry({ ...base, mean: 100.5, bid: 101, rsi: 72 });
    expect(e.trigger).toBe("rsi");
  });
  it("stands aside otherwise, and refuses past the open cap", () => {
    expect(evaluateShortEntry({ ...base, mean: 100.5, bid: 101, rsi: 50 }).pass).toBe(false);
    expect(evaluateShortEntry({ ...base, mean: 99, bid: 101, rsi: 50, openShorts: 3 }).pass).toBe(false);
  });
  it("never guesses without a price", () => {
    expect(evaluateShortEntry({ ...base, mean: null, bid: 101, rsi: 80 }).pass).toBe(false);
  });
  it("sizes down to the lot and refuses under the venue minimum", () => {
    expect(shortVolume(6, 2400, 8, 0.001)).toBe(0.0025);
    expect(shortVolume(1, 2400, 8, 0.001)).toBeNull();
  });
});

describe("shorts are paper only", () => {
  const facts: GoLiveFacts = {
    venue: "kraken", strategyFound: true, strategyVenue: null, hasExits: true, hasStops: true, venueConnected: true, venueCanTrade: true,
    canCancel: true, killSwitch: false, postedTemps: 1, linkedWallet: true, capsComplete: true, freeCashUsd: 100, sizes: [], paperOnly: SHORT_PAPER_ONLY_REASON,
  };
  it("Go live is refused with the reason, even when everything else is ready", () => {
    expect(goLiveBlockers(facts)).toEqual([SHORT_PAPER_ONLY_REASON]);
  });
  it("has its own section on Kraken (API) · Crypto", () => {
    expect(STRATEGY_SOURCES.find((s) => s.id === "short")?.label).toBe("Short (paper)");
    expect(pageForStrategy({ source: "house", kind: "short" })).toEqual({ venue: "kraken", category: "crypto", hash: "short" });
  });
});
