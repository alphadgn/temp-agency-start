import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { matchWatchlist, parseOhlc, parseTickerQuote } from "@/domain/kraken-public";
import { fibonacciZones } from "@/domain/market-overlays";
import {
  KNOWLEDGE_SEED,
  knowledgeResearchDue,
  missingKnowledgeTopics,
  topicFromSetup,
} from "@/domain/knowledge-base";
import { SCAN_CHECKLIST } from "@/domain/scan-checklist-config";
import { evaluateChecklist, recomputeChecklistAfterPriceCorrection, type ScanChecklist } from "@/domain/scan-checklist";
import { housePositionSizing } from "@/domain/house-sizing";
import {
  adx,
  macd,
  rewardRiskAfterFees,
  rewardRiskClears,
  spreadWithinLimit,
} from "@/domain/scan-indicators";
import {
  applyQc,
  factCheckScan,
  gradeDeepCheck,
  qcScan,
  scanListRowFromStored,
  visibleScanRows,
} from "@/domain/scan-pipeline";
import { WATCHLIST } from "@/domain/scan-watchlist";
import { MOCK_SCAN_ROWS } from "./scan-preview-fixture";
import type { Bar } from "@/domain/market-conditions";

const bars = (closes: number[]): Bar[] =>
  closes.map((close) => ({ high: close * 1.01, low: close * 0.99, close, volume: 10 }));
const longBars = bars(Array.from({ length: 120 }, (_, i) => 100 + i + (i % 2 === 0 ? 3 : -3)));

describe("top-20 watchlist", () => {
  it("is the decided 20 Kraken USD altnames", () => {
    expect(WATCHLIST.map((pair) => pair.altname)).toEqual([
      "XBTUSD",
      "ETHUSD",
      "SOLUSD",
      "BNBUSD",
      "XRPUSD",
      "TRXUSD",
      "HYPEUSD",
      "ZECUSD",
      "XMRUSD",
      "XDGUSD",
      "WBTUSD",
      "LINKUSD",
      "ADAUSD",
      "XLMUSD",
      "BCHUSD",
      "NEARUSD",
      "LTCUSD",
      "CCUSD",
      "AVAXUSD",
      "UNIUSD",
    ]);
    expect(WATCHLIST.find((pair) => pair.asset === "DOGE")?.altname).toBe("XDGUSD");
    expect(WATCHLIST.find((pair) => pair.asset === "CC")?.name).toBe("Canton");
    expect(WATCHLIST.find((pair) => pair.asset === "WBT")?.futuresSymbol).toBeNull();
    expect(WATCHLIST.find((pair) => pair.asset === "CC")?.futuresSymbol).toBeNull();
    expect(WATCHLIST.find((pair) => pair.asset === "BTC")?.futuresSymbol).toBe("PF_XBTUSD");
    expect(WATCHLIST.find((pair) => pair.asset === "DOGE")?.futuresSymbol).toBe("PF_DOGEUSD");
  });

  it("maps Kraken response keys back to altnames and reports a pair that is not online", () => {
    const resolved = matchWatchlist(
      {
        XXBTZUSD: { altname: "XBTUSD", wsname: "XBT/USD", status: "online" },
        CCUSD: { altname: "CCUSD", status: "cancel_only" },
      },
      WATCHLIST.filter(
        (pair) => pair.asset === "BTC" || pair.asset === "CC" || pair.asset === "UNI",
      ),
    );
    expect(resolved.find((row) => row.pair.asset === "BTC")).toMatchObject({
      pairKey: "XXBTZUSD",
      online: true,
    });
    expect(resolved.find((row) => row.pair.asset === "CC")?.online).toBe(false);
    expect(resolved.find((row) => row.pair.asset === "UNI")?.reason).toMatch(
      /not in Kraken AssetPairs/,
    );
  });

  it("reads a ticker stored under the response key and drops the forming candle", () => {
    const quote = parseTickerQuote(
      { error: [], result: { XXBTZUSD: { a: ["100.10", "1", "1"], b: ["100.00", "1", "1"] } } },
      "XXBTZUSD",
      "XBTUSD",
    );
    expect(quote).toEqual({ bid: 100, ask: 100.1 });
    const parsed = parseOhlc({
      error: [],
      result: {
        XXBTZUSD: [
          [0, 1, 2, 1, 1.5, 1, 3, 1],
          [1, 1, 2, 1, 1.6, 1, 4, 1],
        ],
        last: 9,
      },
    });
    expect("bars" in parsed && parsed.bars).toEqual([{ high: 2, low: 1, close: 1.5, volume: 3 }]);
  });
});

describe("checklist math", () => {
  it("keeps the decided limits in one config", () => {
    expect(SCAN_CHECKLIST.cost.maxSpreadPct).toBe(0.15);
    expect(SCAN_CHECKLIST.rewardRisk.minRatio).toBe(2);
    expect(SCAN_CHECKLIST.rewardRisk.makerRoundTripPct).toBe(0.8);
    expect(SCAN_CHECKLIST.rewardRisk.takerRoundTripPct).toBe(1.6);
    expect(SCAN_CHECKLIST.adx.threshold).toBe(20);
    expect(SCAN_CHECKLIST.macd).toEqual({ fast: 12, slow: 26, signal: 9 });
    expect(SCAN_CHECKLIST.qc.retireAfterFailedRechecks).toBe(2);
  });

  it("passes a spread of exactly 0.15% and fails one that is wider", () => {
    expect(spreadWithinLimit(99.925, 100.075).pass).toBe(true);
    expect(spreadWithinLimit(99.925, 100.075).spreadPct).toBeCloseTo(0.15, 6);
    expect(spreadWithinLimit(100, 100.2).pass).toBe(false);
    expect(spreadWithinLimit(0, 1).pass).toBe(false);
  });

  it("computes reward to risk after the round-trip fee from known prices", () => {
    // entry 100, stop 95 (5%), target 112 (12%), maker fee 0.80
    // net reward 11.2, net risk 5.8, ratio 11.2 / 5.8
    expect(
      rewardRiskAfterFees({
        entry: 100,
        stop: 95,
        target: 112,
        roundTripFeePct: 0.8,
        direction: "long",
      }),
    ).toBeCloseTo(11.2 / 5.8, 10);
    // entry 100, stop 98 (2%), target 110 (10%)
    expect(
      rewardRiskAfterFees({
        entry: 100,
        stop: 98,
        target: 110,
        roundTripFeePct: 0.8,
        direction: "long",
      }),
    ).toBeCloseTo(9.2 / 2.8, 10);
    expect(
      rewardRiskAfterFees({
        entry: 100,
        stop: 98,
        target: 110,
        roundTripFeePct: 1.6,
        direction: "long",
      }),
    ).toBeCloseTo(8.4 / 3.6, 10);
    const gate = rewardRiskClears({ entry: 100, stop: 98, target: 110, direction: "long" });
    expect(gate.pass).toBe(true);
    expect(rewardRiskClears({ entry: 100, stop: 95, target: 112, direction: "long" }).pass).toBe(
      false,
    );
    expect(
      rewardRiskAfterFees({
        entry: 100,
        stop: 101,
        target: 110,
        roundTripFeePct: 0.8,
        direction: "long",
      }),
    ).toBeNull();
  });

  it("reads ADX 100 on a one-point uptrend and MACD 7 on closes 1 through 39", () => {
    const rising = Array.from({ length: 8 }, (_, i) => ({
      high: 10 + i,
      low: 8 + i,
      close: 9 + i,
    }));
    expect(adx(rising, 2)).toEqual({ adx: 100, plusDi: 50, minusDi: 0 });
    expect(adx(rising.slice(0, 4), 2)).toBeNull();
    const line = macd(Array.from({ length: 39 }, (_, i) => i + 1));
    expect(line?.macd).toBeCloseTo(7, 8);
    expect(line?.histogram).toBeCloseTo(0, 8);
  });
});

describe("checklist gates", () => {
  const base = {
    bars4h: longBars,
    bars1h: longBars,
    bars1d: longBars,
    bid: 100,
    ask: 100.05,
    isBtc: true,
    btcReturn: null,
    futures: "na" as const,
  };

  it("scores Fibonacci from the overlay swing, not a second pivot finder", () => {
    const swing = bars([
      ...Array.from({ length: 111 }, () => 100),
      100, 98, 90, 98, 105, 115, 120, 115, 110,
    ]);
    const fib = fibonacciZones(swing);
    expect(fib?.direction).toBe("up");
    const source = readFileSync("src/domain/scan-checklist.ts", "utf8");
    expect(source).toContain('import { fibonacciZones } from "@/domain/market-overlays"');
    expect(source).not.toMatch(/function fibonacciZones|function swings\(/);
    const check = evaluateChecklist({ ...base, bars4h: swing }).checks.find((item) => item.id === "fibonacci");
    const low = fib!.levels.find((level) => level.ratio === 0.382)!.price;
    const high = fib!.levels.find((level) => level.ratio === 0.618)!.price;
    const stop = fib!.levels.find((level) => level.ratio === 0.786)!.price;
    if (check?.detail.includes("38.2")) {
      expect(check.detail).toContain(Math.min(low, high).toFixed(4));
      expect(check.detail).toContain(Math.max(low, high).toFixed(4));
      expect(check.detail).toContain(stop.toFixed(4));
    } else {
      expect(check?.detail ?? "").toMatch(/confirmed swing|No 4h lean/);
    }
  });

  it("a wide spread is NO TRADE even when the 4h base passes", () => {
    const wide = evaluateChecklist({ ...base, bid: 100, ask: 102 });
    expect(wide.checks.find((check) => check.id === "base")?.state).toBe("pass");
    expect(wide.checks.find((check) => check.id === "spread")?.state).toBe("fail");
    expect(wide.basePassed).toBe(true);
    expect(wide.setup).toBe(false);
    expect(wide.lean).toBe("no_trade");
  });

  it("a missing quote fails the spread gate closed and a score miss does not block on its own", () => {
    const unread = evaluateChecklist({ ...base, bid: null, ask: null });
    expect(unread.checks.find((check) => check.id === "spread")?.state).toBe("fail");
    expect(unread.setup).toBe(false);
    const scored = evaluateChecklist(base);
    const futures = scored.checks.find((check) => check.id === "futures");
    expect(futures?.state).toBe("na");
    expect(futures?.blocking).toBe(false);
    expect(scored.checks.filter((check) => check.blocking).map((check) => check.id)).toEqual([
      "base",
      "spread",
      "reward_risk",
    ]);
  });

  it("fact-check rejects a tampered gate and the second QC failure retires without pausing a strategy", () => {
    const claimed = evaluateChecklist(base);
    const tampered = {
      ...claimed,
      setup: !claimed.setup,
      checks: claimed.checks.map((check) =>
        check.id === "spread"
          ? { ...check, state: check.state === "pass" ? ("fail" as const) : ("pass" as const) }
          : check,
      ),
    };
    expect(factCheckScan(base, tampered).status).toBe("blocked");
    expect(factCheckScan(base, claimed).status).toBe("passed");
    expect(qcScan({ status: "blocked", reasons: ["spread"] }, 0)).toEqual({
      status: "failed_recheck",
      recheckFails: 1,
    });
    expect(qcScan({ status: "blocked", reasons: ["spread"] }, 1)).toEqual({
      status: "retired",
      recheckFails: 2,
    });
    expect(qcScan({ status: "passed", reasons: [] }, 2, "retired").status).toBe("retired");
    const retired = applyQc(claimed, { status: "retired", recheckFails: 2 });
    expect(retired.setup).toBe(false);
    expect(retired.lean).toBe("no_trade");
    const grade = gradeDeepCheck({
      basePassed: true,
      alignment1h: "fail",
      alignment1d: "fail",
      bookQuoteUsd: 100,
      futures: "na",
      failurePatterns: "",
    });
    expect(grade.severity).toBe("high");
    expect(grade.pausesStrategy).toBe(false);
    expect(
      gradeDeepCheck({
        basePassed: false,
        alignment1h: "fail",
        alignment1d: "fail",
        bookQuoteUsd: null,
        futures: "unavailable",
        failurePatterns: "ignored",
      }).ran,
    ).toBe(false);
  });
});

describe("list and knowledge topics", () => {
  it("the mocked fixture stays off any route: 20 rows, three setups by default", () => {
    expect(MOCK_SCAN_ROWS).toHaveLength(20);
    expect(visibleScanRows(MOCK_SCAN_ROWS, false).map((row) => row.asset)).toEqual(["BTC", "ETH", "SOL"]);
    expect(visibleScanRows(MOCK_SCAN_ROWS, true)).toHaveLength(20);
    expect(visibleScanRows(MOCK_SCAN_ROWS, true).at(-1)?.asset).toBe("WBT");
  });

  it("shows setups only, sorted by confidence, and puts an unavailable coin last in the full list", () => {
    const rows = [
      { asset: "SOL", confidence: "low", setup: true, unavailable: false },
      { asset: "ETH", confidence: "high", setup: false, unavailable: false },
      { asset: "BTC", confidence: "medium", setup: true, unavailable: false },
      { asset: "WBT", confidence: "low", setup: false, unavailable: true },
    ];
    expect(visibleScanRows(rows, false).map((row) => row.asset)).toEqual(["BTC", "SOL"]);
    expect(visibleScanRows(rows, true).map((row) => row.asset)).toEqual([
      "ETH",
      "BTC",
      "SOL",
      "WBT",
    ]);
  });

  it("keeps a legacy three-coin row readable and hides an unavailable coin from setups", () => {
    const legacy = scanListRowFromStored({
      asset: "BTC",
      createdAt: "2026-11-24T00:00:00.000Z",
      price: 1,
      lean: "long",
      confidence: "high",
      entryIdea: null,
      invalidation: 1,
      reason: "up",
      indicators: { rsi14: 50, ema20: 1, ema50: 1, trend: "up", volumeRatio: 1 },
    });
    expect(legacy.setup).toBe(true);
    expect(legacy.pair).toBe("XBTUSD");
    const down = scanListRowFromStored({
      ...legacy,
      lean: "no_trade",
      indicators: { unavailable: true },
    });
    expect(down.setup).toBe(false);
    expect(down.unavailable).toBe(true);
  });

  it("seeds the decided desks and queues a new coin without touching an existing row", () => {
    expect(KNOWLEDGE_SEED.map((topic) => `${topic.venue}:${topic.tradingType}`)).toEqual([
      "kraken:spot",
      "kraken:margin",
      "robinhood:stocks",
      "robinhood:options",
      "kalshi:event",
    ]);
    const missing = missingKnowledgeTopics(
      [{ venue: "kraken", coin: "", tradingType: "spot" }],
      KNOWLEDGE_SEED,
    );
    expect(missing.map((topic) => topic.tradingType)).toEqual([
      "margin",
      "stocks",
      "options",
      "event",
    ]);
    expect(topicFromSetup("kraken", { limits: { asset: "BTC" } })).toEqual({
      venue: "kraken",
      coin: "BTC",
      tradingType: "spot",
    });
    expect(topicFromSetup("user", { wallet: { asset: "ETH", type: "options" } })).toEqual({
      venue: "wallet",
      coin: "ETH",
      tradingType: "options",
    });
    expect(topicFromSetup("think_tank", { limits: { asset: "BTC" } })).toBeNull();
    expect(knowledgeResearchDue("pending", new Date().toISOString(), Date.now())).toBe(true);
    expect(knowledgeResearchDue("researched", new Date().toISOString(), Date.now())).toBe(false);
  });

  it("does not import an order path into the scan writers", () => {
    const research = readFileSync("src/lib/scan-research.server.ts", "utf8");
    const market = readFileSync("src/lib/market-conditions.server.ts", "utf8");
    for (const source of [research, market]) {
      expect(source).not.toMatch(/placeSpotOrder|LIVE_ROUTE_ACTIVE|trading-state|killSwitch/);
    }
  });
});

describe("fact-checker price correction", () => {
  const checks = [
    { id: "base" as const, label: "4h base", blocking: true, state: "pass" as const, detail: "4h long" },
    { id: "spread" as const, label: "Spread", blocking: true, state: "pass" as const, detail: "tight" },
    { id: "reward_risk" as const, label: "R:R", blocking: true, state: "pass" as const, detail: "stale ratio" },
  ];
  const checklist = {
    setup: true,
    basePassed: true,
    baseLean: "long" as const,
    lean: "long" as const,
    confidence: "high" as const,
    reason: "4h long.",
    entryIdea: "Buy the 4h lean.",
    invalidation: 97,
    price: 100,
    indicators: {} as ScanChecklist["indicators"],
    checks,
    makerRatio: 99,
    takerRatio: 99,
    target: 110,
    spreadPct: 0.01,
  };

  it("recomputes reward to risk and fails a setup that no longer clears 2:1 after costs", () => {
    const corrected = recomputeChecklistAfterPriceCorrection(checklist, 103, "Coinbase Exchange BTC-USD ticker");
    expect(corrected.price).toBe(103);
    expect(corrected.setup).toBe(false);
    expect(corrected.lean).toBe("no_trade");
    expect(corrected.makerRatio).not.toBe(99);
    expect(corrected.makerRatio).toBeLessThan(2);
    expect(corrected.reason).toContain("below 2:1");
    expect(corrected.checks.find((check) => check.id === "reward_risk")?.state).toBe("fail");
    expect(housePositionSizing({ price: checklist.price, stop: checklist.invalidation })).not.toBe(
      housePositionSizing({ price: corrected.price, stop: corrected.invalidation }),
    );
  });

  it("keeps a setup when the corrected price still clears 2:1 and replaces the stale ratio", () => {
    const corrected = recomputeChecklistAfterPriceCorrection(
      { ...checklist, invalidation: 98, target: 120 },
      101,
      "Coinbase Exchange BTC-USD ticker",
    );
    expect(corrected.setup).toBe(true);
    expect(corrected.price).toBe(101);
    expect(corrected.makerRatio).not.toBe(99);
    expect(rewardRiskClears({ entry: 101, stop: 98, target: 120, direction: "long" }).maker).toBe(corrected.makerRatio);
  });
});
