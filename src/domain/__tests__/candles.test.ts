import { describe, expect, it } from "vitest";
import { applyTradesPage, coverageLine, dedupeCandlesByOpenTime, parseKrakenOhlc, startBackfill, storeIsFresh } from "@/domain/candles";

const H = 3_600_000;

describe("Kraken OHLC rows", () => {
  it("parses rows and drops bad ones", () => {
    const rows = parseKrakenOhlc([[1730419200, "70254.8", "71544.9", "68830.7", "69510.6", "69738.5", "104.1", 3719], ["x"], [1730505600, "0", "0", "0", "0", "0", "0", 0]]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ t: 1730419200000, c: 69510.6, v: 104.1, vwap: 69738.5, trades: 3719 });
  });
});

describe("candle batch de-dupe", () => {
  it("keeps one row per open time and the later update wins", () => {
    const rows = dedupeCandlesByOpenTime([
      { t: 1_000, c: 1 },
      { t: 2_000, c: 2 },
      { t: 1_000, c: 9 },
    ]);
    expect(rows).toEqual([{ t: 1_000, c: 9 }, { t: 2_000, c: 2 }]);
  });
});

describe("store freshness", () => {
  const now = 10 * H;
  it("is fresh when the newest candle is recent and the last closed one was written after it closed", () => {
    expect(storeIsFresh({ openMs: 10 * H, updatedMs: now }, { openMs: 9 * H, updatedMs: 10 * H + 1 }, 60, now)).toBe(true);
  });
  it("is stale when the newest candle is old", () => {
    expect(storeIsFresh({ openMs: 7 * H, updatedMs: 7 * H }, null, 60, now)).toBe(false);
  });
  it("is stale when the last closed candle was only seen half-formed", () => {
    expect(storeIsFresh({ openMs: 10 * H, updatedMs: now }, { openMs: 9 * H, updatedMs: 9 * H + 600_000 }, 60, now)).toBe(false);
  });
  it("an empty store is never fresh", () => {
    expect(storeIsFresh(null, null, 60, now)).toBe(false);
  });
});

describe("extending back from trades", () => {
  it("builds the hour before the oldest candle from its trades, then steps back", () => {
    let s = startBackfill(10 * H, 60);
    expect(s.periodStart).toBe(9 * H);
    const page1 = [
      { price: 100, volume: 1, timeMs: 9 * H + 1 },
      { price: 110, volume: 1, timeMs: 9 * H + 2 },
    ];
    let r = applyTradesPage(s, page1, "cursor-2", 60);
    expect(r.candle).toBeNull();
    expect(r.state.cursor).toBe("cursor-2");
    s = r.state;
    r = applyTradesPage(s, [{ price: 90, volume: 2, timeMs: 9 * H + 3 }, { price: 95, volume: 1, timeMs: 10 * H + 5 }], "c3", 60);
    expect(r.candle).toMatchObject({ t: 9 * H, o: 100, h: 110, l: 90, c: 90, v: 4, trades: 3 });
    expect(r.candle!.vwap).toBeCloseTo((100 + 110 + 180) / 4, 9);
    expect(r.state.periodStart).toBe(8 * H);
  });
  it("stops after a run of empty periods (before the pair was listed)", () => {
    let s = startBackfill(10 * H, 1440);
    for (let i = 0; i < 7; i++) s = applyTradesPage(s, [{ price: 1, volume: 1, timeMs: s.periodStart + 86_400_000 + 1 }], "x", 1440).state;
    expect(s.exhausted).toBe(true);
  });
});

describe("coverage line", () => {
  it("says how many candles and since when", () => {
    expect(coverageLine({ pair: "XBT/USDC", candles: 4320, since: "2024-11-02T00:00:00Z" })).toBe("price history: 4,320 candles since 2 Nov 2024");
    expect(coverageLine(undefined)).toBe("price history: none stored yet");
  });
});
