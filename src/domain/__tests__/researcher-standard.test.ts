import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Bar } from "@/domain/market-conditions";
import { piCycle, tdSequential } from "@/domain/researcher-indicators";
import {
  buildResearcherPacket,
  readingIntegrityProblem,
  type IndicatorField,
} from "@/domain/researcher-packet";
import { parseBtcDominance, parseFearGreed, parseStablecoinPage } from "@/domain/researcher-public";
import {
  RESEARCHER_GROUPS,
  RESEARCHER_INDICATORS,
  RESEARCHER_INTEGRITY_RULES,
  SETUP_REPORT_ITEMS,
  perCycleIndicatorIds,
  perSetupIndicatorIds,
  researcherPrompt,
} from "@/domain/researcher-standard";

function bars(count: number, start = 100): Bar[] {
  return Array.from({ length: count }, (_, index) => {
    const close = start + index;
    return { high: close + 1, low: Math.max(0.5, close - 1), close, volume: 10 + (index % 5) };
  });
}

function packet(overrides: Partial<Parameters<typeof buildResearcherPacket>[0]> = {}) {
  const series = bars(220);
  return buildResearcherPacket({
    asset: "BTC",
    pair: "XBTUSD",
    timeframe: "4h",
    observedAt: "2026-12-07T23:00:00.000Z",
    price: series.at(-1)!.close,
    lean: "no_trade",
    confidence: "low",
    bars: series,
    dailyCloses: Array.from({ length: 360 }, () => 100),
    book: { bids: [{ price: 100, qty: 2000 }], asks: [{ price: 101, qty: 1 }] },
    bookQuoteUsd: 1000,
    futures: { fundingRate: 0.0001, openInterest: 10, basisPct: 0.05 },
    entryIdea: null,
    invalidation: null,
    target: null,
    makerRatio: null,
    takerRatio: null,
    setup: false,
    reason: "No trade.",
    cycle: {
      fearGreed: { value: 6, classification: "Extreme Fear", publishedAt: 1796601600 },
      btcDominance: { btcPct: 54.4, publishedAt: 1796684688 },
      stablecoins: {
        usd: 250_000_000_000,
        coins: 5,
        truncated: true,
        publishedAt: "2026-12-07T23:06:54.000Z",
      },
      btcDailyCloses: Array.from({ length: 360 }, () => 100),
    },
    ...overrides,
  });
}

describe("researcher reporting standard", () => {
  it("keeps five groups, a 21-item report and the integrity rules", () => {
    expect(RESEARCHER_GROUPS.map((group) => group.title)).toEqual([
      "Trend & Momentum",
      "Derivatives Positioning",
      "Order Flow & Liquidity",
      "Sentiment & Market Cycle",
      "Capital Flows & External Confirmation",
    ]);
    expect(SETUP_REPORT_ITEMS).toHaveLength(21);
    expect(RESEARCHER_INTEGRITY_RULES.some((rule) => rule.includes("No qualifying setup"))).toBe(
      true,
    );
    const prompt = researcherPrompt();
    expect(prompt).toContain("value, source, timestamp, and interpretation");
    expect(prompt).toContain("3 to 4 minutes");
    expect(prompt).toContain("No qualifying setup");
    expect(prompt).toContain("do not constitute authorisation");
    for (const group of RESEARCHER_GROUPS) expect(prompt).toContain(group.title);
  });

  it("selects a subset and keeps slow groups on the cycle", () => {
    const setup = perSetupIndicatorIds();
    const cycle = perCycleIndicatorIds();
    expect(setup.length + cycle.length).toBeLessThan(RESEARCHER_INDICATORS.length);
    expect(setup).not.toContain("fear_greed");
    expect(setup).not.toContain("btc_etf_flows");
    expect(cycle).toContain("fear_greed");
    expect(cycle).toContain("pi_cycle");
    expect(cycle).not.toContain("rsi");
    expect(
      RESEARCHER_INDICATORS.filter((item) => item.feed === "coinglass").every(
        (item) => !item.verified,
      ),
    ).toBe(true);
  });

  it("records the four fields and refuses to check an unread feed", () => {
    const result = packet();
    expect(result.report).toHaveLength(21);
    expect(result.qualifyingSetup).toBe(false);
    expect(result.report[14]?.text).toContain("No qualifying setup");
    expect(result.report[16]?.text).toContain("No stop is justified");
    expect(result.fields).toHaveLength(RESEARCHER_INDICATORS.length);
    for (const field of result.fields) {
      expect(field.source.length).toBeGreaterThan(0);
      expect(field.interpretation.length).toBeGreaterThan(0);
      expect(field.observedAt).toBeTruthy();
      expect(readingIntegrityProblem(field)).toBeNull();
      if (!field.checked) expect(field.value).toBeNull();
    }
    const rsi = result.fields.find((field) => field.id === "rsi");
    expect(rsi?.checked).toBe(true);
    expect(rsi?.interpretation).toContain("Bullish perspective");
    expect(rsi?.interpretation).toContain("Bearish perspective");
    expect(rsi?.interpretation).toContain("same value");
    const heatmap = result.fields.find((field) => field.id === "liquidation_heatmap");
    expect(heatmap?.checked).toBe(false);
    expect(heatmap?.value).toBeNull();
    const projection = result.fields.find((field) => field.id === "liquidation_projection");
    expect(projection?.kind).toBe("estimate");
    expect(projection?.interpretation.toLowerCase()).toContain("estimate");
    expect(projection?.interpretation.toLowerCase()).toContain(
      "not a guaranteed liquidation price",
    );
    expect(result.fields.find((field) => field.id === "open_interest")?.interpretation).toContain(
      "not net capital inflow",
    );
    expect(result.fields.find((field) => field.id === "global_long_short")?.checked).toBe(false);
    expect(result.fields.find((field) => field.id === "volume_footprint")?.checked).toBe(false);
    expect(result.fields.find((field) => field.id === "fear_greed")?.cadence).toBe("per_cycle");
    expect(result.fields.find((field) => field.id === "pi_cycle")?.checked).toBe(true);
    expect(result.fields.find((field) => field.id === "stablecoin_mcap")?.interpretation).toContain(
      "smaller stables are omitted",
    );
  });

  it("states no qualifying setup when the candles are too short to score", () => {
    const result = packet({
      bars: bars(2),
      futures: "na",
      book: null,
      bookQuoteUsd: null,
      cycle: null,
      dailyCloses: [],
      price: null,
    });
    expect(result.qualifyingSetup).toBe(false);
    expect(result.fields.find((field) => field.id === "rsi")?.checked).toBe(false);
    expect(result.fields.find((field) => field.id === "fear_greed")?.checked).toBe(false);
    expect(result.report[4]?.text).toContain("not verified");
  });

  it("rejects a checked reading of an unavailable Coinglass indicator", () => {
    const forged: IndicatorField = {
      id: "liquidation_heatmap",
      group: "derivatives",
      label: "Liquidation heatmap",
      value: 1,
      source: "Coinglass",
      observedAt: "2026-12-07T23:00:00.000Z",
      interpretation: "checked",
      availability: "available",
      checked: true,
      kind: "observation",
      cadence: "per_setup",
    };
    expect(readingIntegrityProblem(forged)).toMatch(/Coinglass/);
  });
});

describe("researcher calculations and parsers", () => {
  it("counts a nine-bar TD setup", () => {
    const down = Array.from({ length: 13 }, (_, index) => {
      const close = 100 - index;
      return { high: close + 0.4, low: close - 0.4, close };
    });
    const up = Array.from({ length: 13 }, (_, index) => {
      const close = 100 + index;
      return { high: close + 0.4, low: close - 0.4, close };
    });
    expect(tdSequential(down)?.buySetup).toBe(9);
    expect(tdSequential(up)?.sellSetup).toBe(9);
    expect(tdSequential(down.slice(0, 12))).toBeNull();
  });

  it("withholds Pi Cycle until 350 closes exist", () => {
    expect(piCycle(Array.from({ length: 349 }, () => 100))).toBeNull();
    const cycle = piCycle(Array.from({ length: 350 }, () => 100));
    expect(cycle?.sma111).toBe(100);
    expect(cycle?.sma350Twice).toBe(200);
    expect(cycle?.above).toBe(false);
  });

  it("parses the verified public payloads and rejects empty ones", () => {
    expect(
      parseFearGreed({
        data: [{ value: "6", value_classification: "Extreme Fear", timestamp: "1796601600" }],
      }),
    ).toEqual({
      value: 6,
      classification: "Extreme Fear",
      publishedAt: 1796601600,
    });
    expect(parseFearGreed({ data: [] })).toBeNull();
    expect(
      parseBtcDominance({ data: { market_cap_percentage: { btc: 54.4 }, updated_at: 1796684688 } })
        ?.btcPct,
    ).toBe(54.4);
    expect(parseBtcDominance({})).toBeNull();
    const stables = parseStablecoinPage(
      [
        { market_cap: 10, last_updated: "2026-12-07T00:00:00.000Z" },
        { market_cap: 5, last_updated: "2026-12-07T01:00:00.000Z" },
      ],
      2,
    );
    expect(stables).toEqual({
      usd: 15,
      coins: 2,
      truncated: true,
      publishedAt: "2026-12-07T01:00:00.000Z",
    });
    expect(parseStablecoinPage([], 100)).toBeNull();
  });
});

describe("researcher migration", () => {
  it("adds the packet columns and records the migration", () => {
    const sql = readFileSync(
      new URL(
        "../../../drizzle/migrations/0066_researcher_indicator_readings.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const journal = readFileSync(
      new URL("../../../drizzle/migrations/meta/_journal.json", import.meta.url),
      "utf8",
    );
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS indicator_readings");
    expect(sql).toContain("ADD COLUMN IF NOT EXISTS setup_report");
    expect(sql.toLowerCase()).not.toContain("drop ");
    expect(journal).toContain("0066_researcher_indicator_readings");
  });
});
