import { describe, expect, it } from "vitest";

import { WATCHLIST } from "@/domain/scan-watchlist";
import { collectScan } from "@/lib/scan-collect.server";

const pairs = WATCHLIST.filter((pair) => ["BTC", "ETH", "SOL"].includes(pair.asset));

function ohlc(key: string) {
  const rows = Array.from({ length: 30 }, (_, i) => [i, 100, 101, 99, 100, 100, 10, 1]);
  rows.push([30, 100, 101, 99, 100, 100, 10, 1]);
  return { error: [], result: { [key]: rows, last: 1 } };
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("public scan collection", () => {
  it("keeps going when one pair fails and paces the calls", async () => {
    const sleeps: number[] = [];
    let clock = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/AssetPairs")) {
        return response({
          error: [],
          result: {
            XXBTZUSD: { altname: "XBTUSD", status: "online" },
            XETHZUSD: { altname: "ETHUSD", status: "online" },
            SOLUSD: { altname: "SOLUSD", status: "online" },
          },
        });
      }
      if (url.includes("/Ticker"))
        return response({
          error: [],
          result: {
            XXBTZUSD: { a: ["100.05", "1", "1"], b: ["100", "1", "1"] },
            XETHZUSD: { a: ["10.01", "1", "1"], b: ["10", "1", "1"] },
            SOLUSD: { a: ["20.02", "1", "1"], b: ["20", "1", "1"] },
          },
        });
      if (url.includes("futures.kraken.com")) return response({ result: "success", tickers: [] });
      if (url.includes("ETHUSD")) return response({ error: ["EQuery:Unknown asset pair"] });
      if (url.includes("/Depth"))
        return response({
          error: [],
          result: { SOLUSD: { bids: [["20", "10", 1]], asks: [["20.02", "10", 1]] } },
        });
      if (url.includes("XBTUSD")) return response(ohlc("XXBTZUSD"));
      return response(ohlc("SOLUSD"));
    };
    const result = await collectScan({
      pairs,
      fetchImpl,
      gapMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });
    const byAsset = new Map(result.readings.map((reading) => [reading.asset, reading]));
    expect(byAsset.get("ETH")?.unavailable).toBe(true);
    expect(byAsset.get("BTC")?.unavailable).toBe(false);
    expect(byAsset.get("SOL")?.unavailable).toBe(false);
    expect(byAsset.get("BTC")?.pairKey).toBe("XXBTZUSD");
    expect(result.readings).toHaveLength(3);
    expect(sleeps.some((ms) => ms === 1000)).toBe(true);
  });

  it("backs off once on a rate limit and then reads the pair", async () => {
    let ethHits = 0;
    const sleeps: number[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/AssetPairs"))
        return response({
          error: [],
          result: { XETHZUSD: { altname: "ETHUSD", status: "online" } },
        });
      if (url.includes("/Ticker"))
        return response({
          error: [],
          result: { XETHZUSD: { a: ["10.01", "1", "1"], b: ["10", "1", "1"] } },
        });
      if (url.includes("futures.kraken.com")) return response({ result: "success", tickers: [] });
      if (url.includes("ETHUSD") && url.includes("interval=240")) {
        ethHits += 1;
        if (ethHits === 1) return response({ error: ["EGeneral:Too many requests"] });
      }
      if (url.includes("/Depth"))
        return response({
          error: [],
          result: { XETHZUSD: { bids: [["10", "1", 1]], asks: [["10.01", "1", 1]] } },
        });
      return response(ohlc("XETHZUSD"));
    };
    const result = await collectScan({
      pairs: pairs.filter((pair) => pair.asset === "ETH"),
      fetchImpl,
      gapMs: 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(ethHits).toBe(2);
    expect(sleeps).toContain(1500);
    expect(result.readings[0]?.unavailable).toBe(false);
  });
});
