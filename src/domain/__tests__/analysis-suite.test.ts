import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  defaultAnalysisFilters,
  nextAnalysisFilters,
  scoreAnalysisFilter,
  scoreAnalysisFilters,
  withDefaultAnalysisFilters,
} from "@/domain/analysis-filters";
import { depthImbalance, persistentWalls, spoofFromSnapshots, walkAsks, type DepthSnapshot } from "@/domain/book-depth";
import { btcMagnet, cmeGaps, nearestGaps, parseYahooDaily, returnCorrelation } from "@/domain/cme-gaps";
import { cotPosition, parseCotRows } from "@/domain/cot-positioning";
import { parseGlossary } from "@/domain/glossary";
import { liquidationCascade, nearestLiquidationClusters, projectLiquidationClusters } from "@/domain/liquidation-clusters";
import { buildPairAnalysis, type ReviewInput } from "@/domain/review-suite";
import { SIGNALS, signalSpec } from "@/domain/signals";
import { volumeProfile } from "@/domain/volume-profile";
import type { Bar } from "@/domain/market-conditions";

const glossary = parseGlossary(readFileSync(new URL("../../content/trading-glossary.md", import.meta.url), "utf8"));

function bar(close: number, volume = 10, span = 1): Bar {
  return { high: close + span, low: close - span, close, volume };
}

function bars(n: number, close = 100): Bar[] {
  return Array.from({ length: n }, (_, i) => bar(close + Math.sin(i / 3), 10 + (i % 5), 0.4));
}

function review(over: Partial<ReviewInput> = {}): ReviewInput {
  return {
    asset: "BTC",
    price: 100,
    direction: "long",
    bars: bars(80),
    btcCloses: [],
    bid: 99.95,
    ask: 100.05,
    book: {
      bids: [{ price: 99.9, qty: 20 }, { price: 99, qty: 5 }],
      asks: [{ price: 100.1, qty: 2 }, { price: 101, qty: 4 }],
    },
    thinBookUsd: 50_000,
    snapshots: [],
    futures: { fundingRate: 0.0001, openInterest: 1_000, basisPct: 0.05 },
    gaps: [],
    cotPrints: [],
    liquidation: null,
    entry: 100,
    stop: 95,
    target: 110,
    ...over,
  };
}

describe("CME gaps", () => {
  it("parses Yahoo daily candles and ignores a blank payload", () => {
    const parsed = parseYahooDaily({
      chart: { result: [{ timestamp: [1, 2], indicators: { quote: [{ open: [10, 11], high: [12, 13], low: [9, 10], close: [11, 12] }] } }] },
    });
    expect(parsed).toHaveLength(2);
    expect(parseYahooDaily({ chart: {} })).toBeNull();
  });

  it("keeps an unfilled weekend gap from before 24/7 trading and opens none after", () => {
    const friday = Date.parse("2026-05-01T21:00:00.000Z");
    const sunday = Date.parse("2026-05-03T22:00:00.000Z");
    const later = Date.parse("2026-05-04T22:00:00.000Z");
    const after = Date.parse("2026-06-01T22:00:00.000Z");
    const before = Date.parse("2026-05-29T21:00:00.000Z");
    const gaps = cmeGaps([
      { time: friday, open: 100, high: 102, low: 99, close: 100 },
      { time: sunday, open: 110, high: 112, low: 108, close: 111 },
      { time: later, open: 111, high: 112, low: 108, close: 111 },
      { time: before, open: 111, high: 112, low: 108, close: 111 },
      { time: after, open: 140, high: 141, low: 139, close: 140 },
    ]);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]!.fill).toBe("partial");
    expect(gaps[0]!.low).toBe(100);
    expect(gaps[0]!.high).toBe(110);
    const filled = cmeGaps([
      { time: friday, open: 100, high: 102, low: 99, close: 100 },
      { time: sunday, open: 110, high: 112, low: 99, close: 111 },
    ]);
    expect(filled[0]!.fill).toBe("filled");
    const nearest = nearestGaps(111, gaps);
    expect(nearest.below?.low).toBe(100);
    expect(nearest.above).toBeNull();
  });

  it("uses gaps as magnets for BTC and for pairs that move with it", () => {
    const left = Array.from({ length: 30 }, (_, i) => 100 + i);
    const right = left.map((price) => price * 2);
    const flat = Array.from({ length: 30 }, () => 50);
    expect(returnCorrelation(left, right)).toBeGreaterThan(0.9);
    expect(btcMagnet("BTC", null)).toBe(true);
    expect(btcMagnet("ETH", returnCorrelation(left, right))).toBe(true);
    expect(btcMagnet("DOGE", returnCorrelation(left, flat))).toBe(false);
  });
});

describe("order book", () => {
  const book = {
    bids: [{ price: 99.9, qty: 50 }, { price: 99, qty: 1 }],
    asks: [{ price: 100.1, qty: 1 }, { price: 101, qty: 1 }],
  };

  it("measures imbalance at a band and walks the asks", () => {
    const mid = 100;
    expect(depthImbalance(book, mid, 0.01)).toBeGreaterThan(0.5);
    const walk = walkAsks(book, mid, 100);
    expect(walk.complete).toBe(true);
    expect(walk.slippagePct).not.toBeNull();
    expect(walk.slippagePct!).toBeGreaterThan(0);
  });

  it("treats a wall that vanishes before price reaches it as a spoof heuristic", () => {
    const mid = 100;
    const wall: DepthSnapshot = {
      at: 1,
      mid,
      bids: [{ price: 99.9, qty: 1 }],
      asks: [
        { price: 100.2, qty: 1 },
        { price: 100.3, qty: 1 },
        { price: 100.4, qty: 1 },
        { price: 101, qty: 80 },
      ],
    };
    const gone: DepthSnapshot = {
      at: 2,
      mid,
      bids: wall.bids,
      asks: [
        { price: 100.2, qty: 1 },
        { price: 100.3, qty: 1 },
        { price: 100.4, qty: 1 },
      ],
    };
    expect(spoofFromSnapshots([wall])).toEqual({ value: null, detail: "n/a: fewer than two Depth snapshots" });
    expect(spoofFromSnapshots([wall, gone]).value).toBe(1);
    const stayed = persistentWalls([
      wall,
      { ...gone, at: 2, asks: wall.asks },
    ]);
    expect(stayed.some((item) => item.persistent && item.side === "ask")).toBe(true);
  });
});

describe("liquidation projection and the cascade spread leg", () => {
  it("projects labelled clusters and picks the nearest large ones", () => {
    const read = nearestLiquidationClusters(100, projectLiquidationClusters({ prices: [100, 100, 100, 102], openInterest: 500, fundingRate: 0.01 }));
    expect(read?.label).toMatch(/Projection/);
    expect(read?.source).toBe("projection");
    expect(read?.below?.price).toBeLessThan(100);
    expect(read?.above?.price).toBeGreaterThan(100);
  });

  it("requires a stored spread wider than 3x the median before it flags", () => {
    const history = [0.1, 0.1, 0.12, 0.11, 0.09];
    expect(liquidationCascade({ oiThen: 100, oiNow: 90, ret15mAbs: 40, atr15m: 10, spreadNow: 0.5, spreadHistory: history })).toBe(1);
    expect(liquidationCascade({ oiThen: 100, oiNow: 90, ret15mAbs: 40, atr15m: 10, spreadNow: 0.15, spreadHistory: history })).toBe(0);
    expect(liquidationCascade({ oiThen: 100, oiNow: 98, ret15mAbs: 40, atr15m: 10, spreadNow: 0.5, spreadHistory: history })).toBe(0);
    expect(liquidationCascade({ oiThen: 100, oiNow: 90, ret15mAbs: 40, atr15m: 10, spreadNow: 0.5, spreadHistory: [0.1] })).toBeNull();
  });
});

describe("volume profile and COT", () => {
  it("puts the point of control on the price that traded the most", () => {
    const quiet = Array.from({ length: 20 }, () => bar(100, 1, 0.2));
    const loud = Array.from({ length: 10 }, () => bar(110, 50, 0.2));
    const profile = volumeProfile([...quiet, ...loud], 40);
    expect(profile).not.toBeNull();
    expect(profile!.poc).toBeGreaterThan(105);
    expect(profile!.vah).toBeGreaterThanOrEqual(profile!.val);
    expect(profile!.hvn.length + profile!.lvn.length).toBeGreaterThan(0);
  });

  it("reads leveraged-fund nets and marks an extreme percentile", () => {
    const rows = [1, 2, 3, 4, 20].map((net, i) => ({
      cftc_contract_market_code: "133741",
      report_date_as_yyyy_mm_dd: `2026-01-0${i + 1}`,
      lev_money_positions_long: 100 + net,
      lev_money_positions_short: 100,
      open_interest_all: 1000,
    }));
    const parsed = parseCotRows([...rows, { cftc_contract_market_code: "999", report_date_as_yyyy_mm_dd: "2026-01-01", lev_money_positions_long: 1, lev_money_positions_short: 0 }]);
    expect(parsed.ETH).toHaveLength(0);
    const position = cotPosition("BTC", parsed.BTC);
    expect(position?.extreme).toBe(true);
    expect(position?.percentile).toBe(100);
  });
});

describe("confluence filters", () => {
  it("defaults every signal on and refuses to apply that to an existing strategy without confirmation", () => {
    const defaults = defaultAnalysisFilters();
    expect(Object.keys(defaults).sort()).toEqual([...SIGNALS.map((spec) => spec.id)].sort());
    expect(Object.values(defaults).every(Boolean)).toBe(true);
    expect(withDefaultAnalysisFilters({}).analysis_filters["spoof_guard"]).toBe(true);
    expect(withDefaultAnalysisFilters({ analysis_filters: { rvol: false } }).analysis_filters).toEqual({ rvol: false });
    expect(nextAnalysisFilters({ current: null, next: defaults, confirm: false }).ok).toBe(false);
    const confirmed = nextAnalysisFilters({ current: null, next: defaults, confirm: true });
    expect(confirmed.ok).toBe(true);
    if (confirmed.ok) expect(confirmed.value["funding_z"]).toBe(true);
  });

  it("scores a missing feed as n/a and never as a block", () => {
    const spec = signalSpec("gex")!;
    expect(scoreAnalysisFilter(spec, undefined).state).toBe("na");
    expect(scoreAnalysisFilter(spec, { value: null, at: null, source: "s", note: "n/a: BTC/ETH only" }).weight).toBeNull();
    const scored = scoreAnalysisFilters({
      gex: { value: null, at: null, source: "s", note: "n/a: BTC/ETH only" },
      rvol: { value: 2, at: 1, source: "s" },
    });
    expect(scored.filters.find((row) => row.id === "gex")?.state).toBe("na");
    expect(scored.of).toBe(1);
    expect(scored.filters.every((row) => row.detail.length > 0)).toBe(true);
  });

  it("builds a pair summary that keeps the spread gate and does not block on a filter", () => {
    const summary = buildPairAnalysis(review());
    expect(summary.blocksTrade).toBe(false);
    expect(summary.book.spreadGate).toBe("pass");
    expect(summary.book.thinBook).toBe("pass");
    expect(summary.book.imbalance.map((row) => row.bandPct)).toEqual([0.5, 1, 2]);
    expect(summary.volumeProfile).not.toBeNull();
    expect(summary.liquidations.source).toBe("projection");
    expect(summary.filters.map((row) => row.id)).toEqual(SIGNALS.map((spec) => spec.id));
    expect(summary.filters.find((row) => row.id === "gex")?.state).toBe("na");
    expect(summary.overlays.map((row) => row.id)).toEqual([
      "bollinger",
      "bollinger_squeeze",
      "ichimoku",
      "ema200",
      "atr14",
      "vwap",
      "rsi_divergence",
      "volatility",
      "funding",
      "open_interest",
      "basis",
    ]);
    const wide = buildPairAnalysis(review({ bid: 100, ask: 102, asset: "DOGE", btcCloses: Array.from({ length: 30 }, () => 100) }));
    expect(wide.book.spreadGate).toBe("fail");
    expect(wide.blocksTrade).toBe(false);
    expect(wide.cme.applies).toBe(false);
    expect(wide.cot.state).toBe("na");
  });
});

describe("glossary calc lines", () => {
  it("does not claim a calculation the suite does not perform", () => {
    const margin = glossary.terms.find((term) => term.term.startsWith("Margin"));
    expect(margin?.calc?.startsWith("no")).toBe(true);
    const spoof = glossary.terms.find((term) => term.term === "Spoofing");
    expect(spoof?.calc).toMatch(/Depth snapshots/);
    const profile = glossary.terms.find((term) => term.term.startsWith("Volume profile"));
    expect(profile?.calc?.startsWith("yes")).toBe(true);
    const cot = glossary.terms.find((term) => term.term === "Commitments of Traders");
    expect(cot?.calc?.startsWith("yes")).toBe(true);
    const gap = glossary.terms.find((term) => term.term === "CME gap");
    expect(gap?.calc?.startsWith("yes")).toBe(true);
    const cluster = glossary.terms.find((term) => term.term === "Liquidation cluster projection");
    expect(cluster?.calc?.startsWith("yes")).toBe(true);
    expect(glossary.signals.find((row) => row.signal === "Spoof-wall guard")?.data).toMatch(/Depth snapshots/);
    expect(glossary.signals.find((row) => row.signal === "Liquidation-cascade proxy")?.formula).toContain("spread > 3× median");
  });
});

describe("analysis suite migration", () => {
  it("only adds server-only tables", () => {
    const sql = readFileSync(new URL("../../../drizzle/migrations/0063_analysis_suite.sql", import.meta.url), "utf8");
    expect(sql).toContain("CREATE TABLE public.cme_gaps");
    expect(sql).toContain("CREATE TABLE public.book_depth_snapshots");
    expect(sql).toContain("CREATE TABLE public.pair_spread_history");
    expect(sql).toContain("CREATE TABLE public.cot_readings");
    expect(sql).toContain("REVOKE ALL");
    expect(sql).not.toMatch(/DROP TABLE/i);
    expect(sql).not.toContain("LIVE_ROUTE_ACTIVE");
    expect(sql).not.toContain("live_kill_switch");
  });
});
