import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  bucketMarket,
  fromBaseUnits,
  headline,
  intervalKey,
  marketWindow,
  parseFloorPoints,
  parseSaleEvent,
  parseStats,
  parseListingPage,
  rateApplies,
  type MarketSale,
} from "@/domain/secondary-market";

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 1, 12);

const saleEvent = (over: Record<string, unknown> = {}) => ({
  event_type: "sale",
  event_timestamp: NOW / 1000 - 600,
  closing_date: NOW / 1000 - 600,
  transaction: "0xABC",
  order_hash: "0xDEF",
  quantity: 1,
  buyer: "0xbuyer",
  seller: "0xseller",
  chain: "robinhood",
  nft: { identifier: "17" },
  payment: { quantity: "3050000", decimals: 6, symbol: "USDG", token_address: "0x1" },
  ...over,
});

const sale = (soldAtMs: number, amount: number, symbol = "USDG"): MarketSale => ({ soldAtMs, amount, symbol, quantity: 1, usd: amount, txHash: "", tokenId: "", orderHash: "" });

describe("secondary market parsing", () => {
  it("counts unique listed TEMPs, not duplicate orders", () => {
    const active = (identifier: string) => ({ status: "ACTIVE", asset: { identifier, contract: "0xc60283ebe17f6a6d7b49c1df3602f440d98f5d25" } });
    const page = parseListingPage({ listings: [...Array.from({ length: 86 }, (_, i) => active(String(i))), active("0"), { ...active("100"), status: "CANCELLED" }, { status: "ACTIVE", asset: { identifier: "200", contract: "0xother" } }], next: "page2" });
    expect(page.tokenIds).toHaveLength(86);
    expect(page.next).toBe("page2");
  });
  it("distinguishes a verified empty listing page from an unreadable response", () => {
    expect(parseListingPage({ listings: [], next: null }).tokenIds).toEqual([]);
    expect(() => parseListingPage({ error: "unavailable" })).toThrow();
  });
  it("reads a sale's price from base units and keeps no buyer or seller", () => {
    const s = parseSaleEvent(saleEvent(), () => 1);
    expect(s).toMatchObject({ amount: 3.05, symbol: "USDG", usd: 3.05, tokenId: "17", txHash: "0xabc", soldAtMs: NOW - 600_000 });
    expect(JSON.stringify(s)).not.toContain("0xbuyer");
    expect(JSON.stringify(s)).not.toContain("0xseller");
  });

  it("ignores non-sale events and sales without a price", () => {
    expect(parseSaleEvent(saleEvent({ event_type: "listing" }))).toBeNull();
    expect(parseSaleEvent(saleEvent({ payment: null }))).toBeNull();
    expect(parseSaleEvent(saleEvent({ payment: { quantity: "0", decimals: 6, symbol: "USDG", token_address: "0x1" } }))).toBeNull();
  });

  it("leaves USD unknown when there is no rate", () => {
    expect(parseSaleEvent(saleEvent())?.usd).toBeNull();
  });

  it("converts 18-decimal amounts", () => {
    expect(fromBaseUnits("1500000000000000000", 18)).toBeCloseTo(1.5, 12);
    expect(fromBaseUnits("abc", 18)).toBeNull();
  });

  it("treats OpenSea's 0 floor with no symbol as no floor, never a floor of 0", () => {
    const s = parseStats({ total: { floor_price: 0, floor_price_symbol: "", num_owners: 400, sales: 0, volume: 0, volume_symbol: "USDG" }, intervals: [] });
    expect(s?.floorPrice).toBeNull();
    expect(headline(s, null, null, [], NOW).floor).toBeNull();
  });

  it("maps OpenSea interval names and never guesses unknown ones", () => {
    expect(intervalKey("one_day")).toBe("24h");
    expect(intervalKey("seven_day")).toBe("7d");
    expect(intervalKey("thirty_day")).toBe("30d");
    expect(intervalKey("one_hour")).toBeNull();
  });

  it("reads floor history in seconds or milliseconds", () => {
    const pts = parseFloorPoints({ floor_prices: [{ time: NOW / 1000, token_unit: 3, symbol: "USDG", usd_price: "3" }, { time: NOW - HOUR, token_unit: 2.5 }, { time: NOW, token_unit: null }] });
    expect(pts.map((p) => p.atMs)).toEqual([NOW - HOUR, NOW]);
  });
});

describe("USD rate use", () => {
  it("values stablecoin sales at any age, other currencies only within the hour", () => {
    expect(rateApplies("USDG", 1.0, NOW - 400 * 24 * HOUR, NOW)).toBe(true);
    expect(rateApplies("ETH", 3000, NOW - 2 * HOUR, NOW)).toBe(false);
    expect(rateApplies("ETH", 3000, NOW - 10 * 60_000, NOW)).toBe(true);
    expect(rateApplies("USDG", 0.5, NOW - 2 * HOUR, NOW)).toBe(false);
  });
});

describe("chart buckets", () => {
  it("uses hourly buckets for 24h and daily for 30d", () => {
    expect(marketWindow("24h", NOW, null).bucketMs).toBe(HOUR);
    expect(marketWindow("30d", NOW, null).bucketMs).toBe(24 * HOUR);
  });

  it("All starts at the first stored data point", () => {
    expect(marketWindow("all", NOW, NOW - 50 * 24 * HOUR).startMs).toBe(NOW - 50 * 24 * HOUR);
  });

  it("sums volume and averages price per bucket, and carries the floor forward", () => {
    const win = { startMs: NOW - 3 * HOUR, endMs: NOW, bucketMs: HOUR };
    const b = bucketMarket(
      [sale(NOW - 2.5 * HOUR, 3), sale(NOW - 2.4 * HOUR, 5), sale(NOW - 0.5 * HOUR, 4, "ETH")],
      [{ atMs: NOW - 5 * HOUR, price: 2.9, symbol: "USDG", usd: 2.9 }, { atMs: NOW - 1.5 * HOUR, price: 3.1, symbol: "USDG", usd: 3.1 }],
      win,
      "USDG",
    );
    expect(b.map((x) => x.sales)).toEqual([2, 0, 1]);
    expect(b[0]).toMatchObject({ volume: 8, avgPrice: 4, floor: 2.9 });
    expect(b[1]).toMatchObject({ volume: 0, avgPrice: null, floor: 3.1 });
    // A sale in another currency is counted but never mixed into the price or volume.
    expect(b[2]).toMatchObject({ volume: 0, avgPrice: null });
  });

  it("has no floor before the first floor point", () => {
    const b = bucketMarket([], [], { startMs: NOW - HOUR, endMs: NOW, bucketMs: HOUR }, "USDG");
    expect(b[0]?.floor).toBeNull();
  });
});

describe("public home chart", () => {
  it("shows no holder trading results", () => {
    const perf = readFileSync("src/lib/performance.functions.ts", "utf8");
    const chart = readFileSync("src/components/CollectionChart.tsx", "utf8");
    expect(perf).not.toMatch(/export const publicPerformance/);
    expect(chart).not.toMatch(/performance\.functions/);
  });
});
