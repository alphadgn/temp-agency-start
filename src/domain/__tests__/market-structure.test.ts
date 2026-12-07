import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { CME_CRYPTO_247_MS, cmeGapsFromCandles, nearestCmeGaps, parseYahooDailyCandles, type CmeCandle } from "@/domain/cme-gaps";
import { depthImbalance, restingWalls, spoofGuardValue, spoofWalls, walkBook, type BookLevel } from "@/domain/book-structure";
import { cascadeWithSpread, parseCoinglassHeatmap, projectLiquidationClusters } from "@/domain/liquidation-clusters";
import { volumeProfile } from "@/domain/volume-profile";
import { cotPosition, parseCftcRows } from "@/domain/cot-positioning";
import {
  DEFAULT_ON_FILTER_IDS,
  confluenceFiltersFor,
  defaultOnFiltersRegistered,
  scoreConfluenceSet,
  thinkTankFilterIds,
  withConfluenceDefaults,
} from "@/domain/confluence-filters";
import { buildPairStructure, scoreReviewOverlays } from "@/domain/review-structure";
import { findTerm, parseGlossary } from "@/domain/glossary";
import type { Bar } from "@/domain/market-conditions";

const hour = 3_600_000;
const day = 24 * hour;

function candle(t: number, open: number, close: number, high = Math.max(open, close), low = Math.min(open, close)): CmeCandle {
  return { t, open, high, low, close };
}

describe("CME gaps", () => {
  it("keeps a pre-24/7 weekend gap and ignores one that opens after 2026-05-29", () => {
    const friday = Date.parse("2026-05-22T21:00:00.000Z");
    const sunday = friday + 45 * hour;
    expect(sunday).toBeLessThan(CME_CRYPTO_247_MS);
    const laterFriday = Date.parse("2026-06-05T21:00:00.000Z");
    const gaps = cmeGapsFromCandles([
      candle(friday, 100, 100, 101, 99),
      candle(sunday, 110, 112, 112, 110),
      candle(laterFriday, 120, 120, 121, 119),
      candle(laterFriday + 45 * hour, 130, 130, 131, 129),
    ]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ openDate: "2026-05-24", low: 100, high: 110, status: "unfilled" });
  });

  it("marks a gap partial when price enters it and filled when price reaches the far side", () => {
    const friday = Date.parse("2026-05-15T21:00:00.000Z");
    const sunday = friday + 45 * hour;
    const partial = cmeGapsFromCandles([
      candle(friday, 100, 100, 101, 99),
      candle(sunday, 110, 108, 110, 105),
    ]);
    expect(partial[0]?.status).toBe("partially_filled");
    const filled = cmeGapsFromCandles([
      candle(friday, 100, 100, 101, 99),
      candle(sunday, 110, 108, 110, 105),
      candle(sunday + day, 104, 99, 104, 98),
    ]);
    expect(filled[0]?.status).toBe("filled");
    expect(filled[0]?.filledAt).toBe("2026-05-18");
  });

  it("reports the nearest open gap above and below a BTC price", () => {
    const gaps = [
      { openDate: "2026-01-01", low: 90, high: 95, far: 90, status: "unfilled" as const, filledAt: null },
      { openDate: "2026-02-01", low: 110, high: 120, far: 110, status: "partially_filled" as const, filledAt: null },
      { openDate: "2026-03-01", low: 140, high: 150, far: 140, status: "filled" as const, filledAt: "2026-03-02" },
    ];
    expect(nearestCmeGaps(gaps, 100)).toEqual({
      below: gaps[0],
      above: gaps[1],
      inside: null,
    });
  });

  it("parses Yahoo daily BTC=F candles and rejects an empty chart", () => {
    const parsed = parseYahooDailyCandles({
      chart: { result: [{ timestamp: [1_700_000_000], indicators: { quote: [{ open: [10], high: [12], low: [9], close: [11] }] } }] },
    });
    expect(parsed).toEqual([{ t: 1_700_000_000_000, open: 10, high: 12, low: 9, close: 11 }]);
    expect(parseYahooDailyCandles({ chart: { result: [] } })).toBeNull();
  });
});

describe("order book structure", () => {
  const bids: BookLevel[] = [
    { price: 100, qty: 10 },
    { price: 99.6, qty: 20 },
    { price: 99, qty: 30 },
    { price: 98, qty: 40 },
  ];
  const asks: BookLevel[] = [
    { price: 100.05, qty: 1 },
    { price: 100.4, qty: 2 },
    { price: 101, qty: 5 },
    { price: 102, qty: 50 },
  ];

  it("computes bid/ask imbalance at 0.5%, 1% and 2% from mid", () => {
    const near = depthImbalance(bids, asks, 0.005);
    const mid = depthImbalance(bids, asks, 0.01);
    const wide = depthImbalance(bids, asks, 0.02);
    expect(near.bandPct).toBe(0.5);
    expect(mid.bandPct).toBe(1);
    expect(wide.bandPct).toBe(2);
    expect(near.value).not.toBeNull();
    expect(wide.value).toBeGreaterThan(0);
    expect(mid.bidQuote).toBeGreaterThan(mid.askQuote!);
  });

  it("walks the book and reports slippage for the planned size", () => {
    const buy = walkBook("buy", bids, asks, 200);
    expect(buy.complete).toBe(true);
    expect(buy.avgPrice).toBeGreaterThan(100.05);
    expect(buy.slippagePct).toBeGreaterThan(0);
    const tooBig = walkBook("buy", bids, asks, 1_000_000);
    expect(tooBig.complete).toBe(false);
    expect(tooBig.filledQuote).toBeGreaterThan(0);
  });

  it("keeps a persistent wall and flags a wall that vanishes before price reaches it", () => {
    const wall = { price: 110, qty: 1000 };
    const dust: BookLevel[] = [100.1, 100.2, 100.3, 100.4, 100.5].map((price) => ({ price, qty: 1 }));
    const snap = (at: number, ask: BookLevel | null) => ({
      at,
      bids: [{ price: 100, qty: 1 }],
      asks: ask ? [ask, ...dust] : dust,
    });
    const stayed = [snap(1, wall), snap(2, wall)];
    expect(restingWalls(stayed, 1_000).some((row) => row.persistent && row.side === "ask")).toBe(true);
    const gone = [snap(1, wall), snap(2, { price: 100.1, qty: 1 })];
    expect(spoofWalls(gone, 1_000).some((row) => row.side === "ask")).toBe(true);
    expect(spoofGuardValue([snap(1, wall)])).toBeNull();
    expect(spoofGuardValue(gone)).toBe(1);
    expect(spoofGuardValue(stayed)).toBe(0);
  });
});

describe("liquidation clusters and the cascade spread leg", () => {
  it("projects long and short clusters and labels them as a projection", () => {
    const projection = projectLiquidationClusters({ price: 100, openInterest: 1_000, fundingRate: 0.001, recentPrices: [100, 102] });
    expect(projection.source).toBe("projection");
    expect(projection.label).toMatch(/Not observed liquidations/);
    expect(projection.clusters.some((cluster) => cluster.side === "long" && cluster.price < 100)).toBe(true);
    expect(projection.clusters.some((cluster) => cluster.side === "short" && cluster.price > 100)).toBe(true);
    expect(projection.below?.price).toBeLessThan(100);
    expect(projection.above?.price).toBeGreaterThan(100);
  });

  it("uses a Coinglass heatmap when the payload is real and ignores a foreign shape", () => {
    const parsed = parseCoinglassHeatmap({ data: [{ price: 90, longUsd: 5_000_000, shortUsd: 0 }, { price: 110, longUsd: 0, shortUsd: 4_000_000 }] });
    expect(parsed?.source).toBe("coinglass");
    expect(parsed?.label).toMatch(/Coinglass/);
    expect(parseCoinglassHeatmap({ error: "no" })).toBeNull();
  });

  it("requires spread > 3x the stored median before a cascade flag", () => {
    const history = [0.01, 0.02, 0.01, 0.015, 0.012];
    expect(cascadeWithSpread({ oiThen: 100, oiNow: 90, ret15mAbs: 40, atr15m: 10, spreadPct: 0.1, spreadHistory: history })).toBe(1);
    expect(cascadeWithSpread({ oiThen: 100, oiNow: 90, ret15mAbs: 40, atr15m: 10, spreadPct: 0.02, spreadHistory: history })).toBe(0);
    expect(cascadeWithSpread({ oiThen: 100, oiNow: 90, ret15mAbs: 40, atr15m: 10, spreadPct: null, spreadHistory: [] })).toBeNull();
    expect(cascadeWithSpread({ oiThen: 100, oiNow: 99, ret15mAbs: 1, atr15m: 10, spreadPct: null, spreadHistory: [] })).toBe(0);
  });
});

describe("volume profile and COT", () => {
  it("finds POC, value area, and high and low volume nodes", () => {
    const bars = Array.from({ length: 30 }, (_, i) => {
      const close = i < 20 ? 100 : 110;
      const volume = i === 10 ? 500 : 10;
      return { high: close + 1, low: close - 1, close, volume };
    });
    const profile = volumeProfile(bars);
    expect(profile.poc).not.toBeNull();
    expect(profile.vah).toBeGreaterThanOrEqual(profile.val!);
    expect(profile.binCount).toBeGreaterThan(3);
    expect(profile.hvn.length + profile.lvn.length).toBeGreaterThan(0);
  });

  it("scores CME BTC and ETH positioning and leaves a short history as n/a", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      market_and_exchange_names: "BITCOIN - CHICAGO MERCANTILE EXCHANGE",
      report_date_as_yyyy_mm_dd: `2026-01-${String(i + 1).padStart(2, "0")}`,
      lev_money_positions_long: 100 + i * 10,
      lev_money_positions_short: 80,
    }));
    rows.push({
      market_and_exchange_names: "MICRO BITCOIN - CHICAGO MERCANTILE EXCHANGE",
      report_date_as_yyyy_mm_dd: "2026-01-11",
      lev_money_positions_long: 1,
      lev_money_positions_short: 1,
    });
    rows.push({
      market_and_exchange_names: "ETHER - CHICAGO MERCANTILE EXCHANGE",
      report_date_as_yyyy_mm_dd: "2026-01-11",
      lev_money_positions_long: 10,
      lev_money_positions_short: 40,
    });
    const parsed = parseCftcRows(rows);
    expect(parsed.some((row) => row.market === "BTC" && row.reportDate === "2026-01-11")).toBe(false);
    const btc = cotPosition(parsed, "BTC");
    expect(btc.extreme).toBe("crowded_long");
    expect(btc.percentile).toBeGreaterThanOrEqual(90);
    expect(cotPosition(parsed, "ETH").extreme).toBe("na");
  });
});

describe("confluence filters", () => {
  it("turns the named set on by default and keeps every id in the registry", () => {
    expect(defaultOnFiltersRegistered()).toBe(true);
    expect(DEFAULT_ON_FILTER_IDS).toEqual(expect.arrayContaining([
      "funding_z", "basis_bps", "oi_long_liquidation", "liquidation_cascade",
      "analogue_p_tp", "analogue_p_up", "flow_imbalance", "cvd", "cvd_divergence",
      "large_print_share", "rvol", "vwap_distance", "bollinger_z", "bollinger_squeeze",
      "fibonacci_distance_pct", "ichimoku_cloud_position", "macd_hist", "rv_regime",
      "gex", "gamma_flip_distance", "max_pain_distance", "put_call", "iv_rv",
      "wash_pump_guard", "spoof_guard",
    ]));
    expect(new Set(DEFAULT_ON_FILTER_IDS).size).toBe(DEFAULT_ON_FILTER_IDS.length);
    expect(thinkTankFilterIds()).toEqual(DEFAULT_ON_FILTER_IDS);
    expect(confluenceFiltersFor({ armed: false, params: {} })).toEqual(DEFAULT_ON_FILTER_IDS);
    expect(confluenceFiltersFor({ armed: true, params: {} })).toEqual([]);
    expect(confluenceFiltersFor({ armed: true, params: { confluence_filters: ["funding_z"] } })).toEqual(["funding_z"]);
    expect(confluenceFiltersFor({ armed: false, params: { confluence_filters: [] } })).toEqual([]);
    expect(withConfluenceDefaults({ rules: [] }).confluence_filters).toEqual([...DEFAULT_ON_FILTER_IDS]);
  });

  it("reports n/a for a feed the pair does not have and excludes it from the score", () => {
    const scored = scoreConfluenceSet(["gex", "rvol", "spoof_guard"], {
      gex: { value: null, at: null, source: "Deribit", note: "no options feed for SOL" },
      rvol: { value: 2, at: 1, source: "Kraken hourly candles" },
    });
    expect(scored.rows.find((row) => row.id === "gex")?.state).toBe("na");
    expect(scored.rows.find((row) => row.id === "spoof_guard")?.state).toBe("na");
    expect(scored.rows.find((row) => row.id === "rvol")).toMatchObject({ state: "pass", weight: 1 });
    expect(scored.excluded).toBe(2);
    expect(scored.included).toBe(1);
    expect(scored.score).toBe(1);
    expect(scored.blocks).toBe(false);
    const onlyMissing = scoreConfluenceSet(["gex"], { gex: { value: null, at: null, source: "Deribit" } });
    expect(onlyMissing.score).toBeNull();
    expect(onlyMissing.blocks).toBe(false);
  });
});

describe("review summary", () => {
  const bars: Bar[] = Array.from({ length: 80 }, (_, i) => ({ high: 101 + i, low: 99 + i, close: 100 + i, volume: 10 }));

  it("scores the overlays and keeps the spread gate beside the new book figures", () => {
    const overlays = scoreReviewOverlays({
      bars4h: bars,
      hourly: bars.map((bar, i) => ({ t: i * hour, o: bar.close, h: bar.high, l: bar.low, c: bar.close, v: bar.volume })),
      lean: "long",
      price: 179,
      fundingRate: 0.0001,
      fundingZ: 2.4,
      openInterest: 10,
      oiQuadrant: 1,
      basisBps: 5,
    });
    for (const id of ["bollinger", "ichimoku", "ema200", "atr14", "session_vwap", "rsi_divergence", "volatility", "funding", "open_interest", "basis"]) {
      expect(overlays.some((row) => row.id === id)).toBe(true);
    }
    expect(overlays.find((row) => row.id === "funding")?.state).toBe("fail");
    expect(overlays.find((row) => row.id === "atr14")?.state).toBe("pass");
    const summary = buildPairStructure({
      pair: "XBTUSD",
      asset: "BTC",
      price: 179,
      btcPrice: 179,
      lean: "long",
      bars4h: bars,
      hourly: [],
      bid: 178.9,
      ask: 179.05,
      bids: [{ price: 178.9, qty: 2 }],
      asks: [{ price: 179.05, qty: 2 }],
      snapshots: [],
      invalidation: 170,
      target: 200,
      makerRatio: 2,
      cmeGaps: [],
      fundingRate: 0.0001,
      fundingZ: 0,
      openInterest: 10,
      oiQuadrant: 1,
      basisBps: 5,
      recentPrices: [179],
      cotRows: [],
      readings: { gex: { value: null, at: null, source: "Deribit", note: "no options feed" } },
      bookQuoteUsd: 10_000,
    });
    expect(summary.confluenceOnly).toBe(true);
    expect(summary.book.spreadGate).toBe("pass");
    expect(summary.book.thinBook).toBe("fail");
    expect(summary.book.makerRatioWithWalk).not.toBeNull();
    expect(summary.filters.blocks).toBe(false);
    expect(summary.filters.rows.find((row) => row.id === "gex")?.state).toBe("na");
    expect(summary.cme.status).toBe("ok");
    expect(summary.liquidation.source).toBe("projection");
  });
});

describe("glossary calc lines", () => {
  const glossary = parseGlossary(readFileSync(new URL("../../content/trading-glossary.md", import.meta.url), "utf8"));

  it("does not claim a calculation the code does not make", () => {
    expect(findTerm(glossary, "Leverage")?.calc).toMatch(/^no/);
    expect(findTerm(glossary, "Margin: isolated vs cross")?.calc).toMatch(/^no/);
    expect(findTerm(glossary, "Breakout")?.calc).toMatch(/^partly/);
    expect(findTerm(glossary, "Retest (role reversal)")?.calc).toMatch(/^partly/);
    expect(findTerm(glossary, "Liquidation price")?.calc).toMatch(/projection/i);
    expect(findTerm(glossary, "Volume profile / POC")?.calc).toMatch(/OHLCV/);
    expect(findTerm(glossary, "Commitments of Traders")?.calc).toMatch(/Bitcoin and Ether/);
    expect(findTerm(glossary, "Spoofing")?.calc).toMatch(/REST/);
    expect(glossary.signals.find((row) => row.signal === "Spoof-wall guard")?.data).toMatch(/Depth/);
  });
});
