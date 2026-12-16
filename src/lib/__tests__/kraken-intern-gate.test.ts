import { describe, expect, it } from "vitest";

import { evaluateChecklist, type ChecklistInput } from "@/domain/scan-checklist";
import { gateKrakenReading } from "@/lib/market-conditions.server";
import type { PairReading } from "@/lib/scan-collect.server";

const NOW = Date.parse("2026-12-16T16:00:00Z");
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();
const STALE_CLOSE = 12345.67;

function input(over: Partial<ChecklistInput> = {}): ChecklistInput {
  return {
    bars4h: [],
    bars1h: [{ high: STALE_CLOSE, low: STALE_CLOSE, close: STALE_CLOSE, volume: 1 }],
    bars1d: [{ high: 10, low: 9, close: 10, volume: 1 }],
    bid: 100,
    ask: 100.05,
    isBtc: true,
    btcReturn: null,
    futures: "na",
    ...over,
  };
}

function reading(args: {
  values?: ChecklistInput;
  closes: { "4h": string | null; "1h": string | null; "1d": string | null };
  ticker?: string;
}): PairReading {
  const values = args.values ?? input();
  return {
    asset: "BTC",
    altname: "XBTUSD",
    name: "Bitcoin",
    pairKey: "XXBTZUSD",
    unavailable: false,
    error: null,
    input: values,
    checklist: evaluateChecklist(values),
    bookQuoteUsd: 50_000,
    book: { bids: [{ price: 100, qty: 1 }], asks: [{ price: 100.05, qty: 1 }] },
    futuresState: "na",
    provenance: {
      tickerReadAt: args.ticker ?? iso(1),
      bookReadAt: iso(0),
      candleCloses: args.closes,
    },
  };
}

const freshCloses = { "4h": iso(60), "1h": iso(30), "1d": iso(16 * 60) };

describe("Kraken flagged readings", () => {
  it("hands a fresh reading through unchanged", () => {
    const raw = reading({ closes: freshCloses });
    const gated = gateKrakenReading(raw, NOW);
    expect(gated.check.state).toBe("fresh");
    expect(gated.reading.input?.bid).toBe(100);
    expect(gated.reading.input?.bars1h).toHaveLength(1);
    expect(gated.reading.checklist).toBe(raw.checklist);
  });

  it("withholds a stale 4h base and drops the raw reading", () => {
    const gated = gateKrakenReading(reading({ closes: { ...freshCloses, "4h": iso(9 * 60) } }), NOW);
    expect(gated.check.state).toBe("withheld");
    expect(gated.reading.input).toBeNull();
    expect(gated.reading.checklist).toBeNull();
    expect(gated.reading.unavailable).toBe(true);
  });

  it("blanks a flagged quote so the spread gate reads n/a and fails closed", () => {
    const raw = reading({ closes: freshCloses, ticker: iso(6) });
    expect(raw.checklist?.checks.find((check) => check.id === "spread")?.state).toBe("pass");
    const gated = gateKrakenReading(raw, NOW);
    expect(gated.check).toMatchObject({ state: "flagged", quoteUsable: false });
    expect(gated.reading.input?.bid).toBeNull();
    expect(gated.reading.input?.ask).toBeNull();
    expect(gated.reading.book).toBeNull();
    expect(gated.reading.bookQuoteUsd).toBeNull();
    expect(gated.reading.checklist?.checks.find((check) => check.id === "spread")).toMatchObject({
      state: "fail",
      detail: "Bid/ask was not read, so the spread gate fails closed.",
    });
    expect(JSON.stringify(gated.reading.checklist)).not.toContain("100.05");
  });

  it("hands flagged secondary bars over empty and keeps a usable quote", () => {
    const gated = gateKrakenReading(reading({ closes: { ...freshCloses, "1h": iso(3 * 60), "1d": null } }), NOW);
    expect(gated.check.state).toBe("flagged");
    expect(gated.check.quoteUsable).toBe(true);
    expect(gated.reading.input?.bid).toBe(100);
    expect(gated.reading.input?.bars1h).toEqual([]);
    expect(gated.reading.input?.bars1d).toEqual([]);
    expect(gated.reading.input?.bars4h).toEqual([]);
    expect(JSON.stringify(gated.reading)).not.toContain(String(STALE_CLOSE));
    expect(gated.reading.checklist?.checks.find((check) => check.id === "alignment_1h")?.state).toBe("na");
    expect(gated.reading.checklist?.checks.find((check) => check.id === "alignment_1d")?.state).toBe("na");
  });
});
