import { describe, expect, it } from "vitest";

import { ROBINHOOD_WATCHLIST } from "@/domain/equity-watchlist";
import { bestSetup, internFeedCheck, internFeedReport, mergeInternChecks, type InternFeedInput } from "@/domain/intern";
import { RULE_BOOK_SLOTS, ruleBookBody } from "@/domain/researcher-standard";
import { parseEquityHistoricals, parseEquityQuotes, sessionBars4h, type StampedBar } from "@/domain/robinhood-public";
import { THINK_TANK_STAGES, preMuseStages, stageLabel } from "@/domain/muse-qc";

const NOW = Date.parse("2026-12-14T16:00:00Z");
const iso = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

function feed(over: Partial<InternFeedInput> = {}): InternFeedInput {
  return {
    venue: "kraken", asset: "BTC", now: NOW, unavailable: false, error: null, quoteAt: iso(1),
    candleCloses: { "4h": iso(60), "1h": iso(30), "1d": iso(16 * 60) },
    ...over,
  };
}

describe("the Intern's freshness gate", () => {
  it("passes a feed that is present and recent", () => {
    expect(internFeedCheck(feed())).toMatchObject({ state: "fresh", quoteUsable: true, notes: [] });
  });

  it("withholds an asset whose 4h base is missing, stale or future-dated", () => {
    for (const four of [null, iso(9 * 60), new Date(NOW + 10 * 60_000).toISOString()]) {
      const check = internFeedCheck(feed({ candleCloses: { "4h": four, "1h": iso(30), "1d": iso(60) } }));
      expect(check.state).toBe("withheld");
      expect(check.quoteUsable).toBe(false);
      expect(check.notes[0]).toContain("Withheld from the Researcher");
    }
  });

  it("flags a missing or old quote and never lets it reach the spread gate", () => {
    expect(internFeedCheck(feed({ quoteAt: null }))).toMatchObject({ state: "flagged", quoteUsable: false });
    expect(internFeedCheck(feed({ quoteAt: iso(6) }))).toMatchObject({ state: "flagged", quoteUsable: false });
  });

  it("flags stale secondary bars without withholding the asset", () => {
    const check = internFeedCheck(feed({ candleCloses: { "4h": iso(60), "1h": iso(3 * 60), "1d": null } }));
    expect(check.state).toBe("flagged");
    expect(check.quoteUsable).toBe(true);
    expect(check.notes).toHaveLength(2);
  });

  it("reports an asset the venue did not return as unavailable with the venue's reason", () => {
    expect(internFeedCheck(feed({ unavailable: true, error: "HTTP 503" }))).toMatchObject({ state: "unavailable", notes: ["HTTP 503"] });
  });

  it("allows stock bars across a weekend but needs a quote from the last 15 minutes", () => {
    const weekend = feed({ venue: "robinhood", asset: "SPY", quoteAt: iso(60 * 60), candleCloses: { "4h": iso(67 * 60), "1h": iso(67 * 60), "1d": iso(67 * 60) } });
    expect(internFeedCheck(weekend)).toMatchObject({ state: "flagged", quoteUsable: false });
    expect(internFeedCheck({ ...weekend, quoteAt: iso(5) }).state).toBe("fresh");
    expect(internFeedCheck({ ...weekend, candleCloses: { ...weekend.candleCloses, "4h": iso(100 * 60) } }).state).toBe("withheld");
  });

  it("counts one line per asset and says what was handed over", () => {
    const first = [internFeedCheck(feed()), internFeedCheck(feed({ asset: "ETH", unavailable: true, error: "x" }))];
    const second = [internFeedCheck(feed({ asset: "ETH" })), internFeedCheck(feed({ asset: "SOL", quoteAt: null }))];
    const report = internFeedReport("kraken", mergeInternChecks(first, second));
    expect(report).toMatchObject({ total: 3, fresh: 2, flagged: 1, withheld: 0, unavailable: 0 });
    expect(report.summary).toBe("Kraken top 20: 3 pulled, 3 handed to the Researcher (2 fresh, 1 flagged), 0 withheld as stale, 0 unavailable.");
  });
});

describe("Robinhood public market data", () => {
  it("lists the 10 stocks and ETFs the owner chose", () => {
    expect(ROBINHOOD_WATCHLIST.map((item) => item.symbol)).toEqual(["SPY", "QQQ", "NVDA", "AAPL", "TSLA", "MSFT", "AMZN", "GOOGL", "META", "AMD"]);
  });

  it("drops interpolated and unreadable bars and never fills a gap", () => {
    const bars = parseEquityHistoricals({ results: [{ symbol: "spy", historicals: [
      { begins_at: "2026-12-11T15:00:00Z", high_price: "10", low_price: "9", close_price: "9.5", volume: 100, interpolated: false },
      { begins_at: "2026-12-11T16:00:00Z", high_price: "10", low_price: "9", close_price: "9.5", volume: 0, interpolated: true },
      { begins_at: "2026-12-11T17:00:00Z", high_price: "bad", low_price: "9", close_price: "9.5", volume: 5 },
    ] }] });
    expect(bars.get("SPY")).toHaveLength(1);
    expect(parseEquityHistoricals(null).size).toBe(0);
  });

  it("keeps a quote only when bid and ask are usable", () => {
    const quotes = parseEquityQuotes({ results: [
      { symbol: "SPY", bid_price: "700.10", ask_price: "700.20", venue_bid_time: "2026-12-14T15:59:00Z", venue_ask_time: "2026-12-14T15:58:00Z", trading_halted: false },
      { symbol: "QQQ", bid_price: "0.000000", ask_price: "640.20", venue_bid_time: "2026-12-14T15:59:00Z", venue_ask_time: "2026-12-14T15:59:00Z" },
    ] });
    expect(quotes.get("SPY")).toEqual({ bid: 700.1, ask: 700.2, quotedAt: "2026-12-14T15:58:00.000Z", halted: false });
    expect(quotes.get("QQQ")).toMatchObject({ bid: null, ask: null });
  });

  it("builds session bars from closed hours only and leaves the open group out", () => {
    const hour = (day: string, h: number, close: number): StampedBar => ({ beginsAt: Date.parse(`${day}T${String(h).padStart(2, "0")}:00:00Z`), high: close + 1, low: close - 1, close, volume: 10 });
    const friday = [14, 15, 16, 17, 18, 19, 20].map((h, i) => hour("2026-12-11", h, 100 + i));
    const monday = [hour("2026-12-14", 14, 200), hour("2026-12-14", 15, 201), hour("2026-12-14", 16, 202)];
    const built = sessionBars4h([...friday, ...monday], NOW);
    // Friday: 4 hours + 3 hours. Monday 14:00 has closed, 15:00 ends exactly now, 16:00 is still forming.
    expect(built.bars).toHaveLength(2);
    expect(built.bars[0]).toEqual({ high: 104, low: 99, close: 103, volume: 40 });
    expect(built.bars[1]).toEqual({ high: 107, low: 103, close: 106, volume: 30 });
    expect(built.closedAt).toBe("2026-12-11T21:00:00.000Z");
  });
});

describe("best setup per venue", () => {
  const row = (asset: string, confidence: string, ratio: number | null, setup = true, unavailable = false) => ({ asset, confidence, ratio, setup, unavailable });
  it("picks by confidence, then reward to risk, and returns null when there is no setup", () => {
    const rows = [row("AAA", "medium", 5), row("BBB", "high", 2.1), row("CCC", "high", 3.4), row("DDD", "high", 9, false), row("EEE", "high", 9, true, true)];
    expect(bestSetup(rows, (r) => r.ratio)?.asset).toBe("CCC");
    expect(bestSetup([row("AAA", "high", 1, false)], (r) => r.ratio)).toBeNull();
  });
});

describe("the Intern in the corporate structure", () => {
  it("is the first rule book and the first Think Tank stage", () => {
    expect(RULE_BOOK_SLOTS[0]).toMatchObject({ id: "intern", title: "Intern", written: true });
    expect(THINK_TANK_STAGES[0]).toBe("intern");
    expect(stageLabel("intern")).toBe("Intern");
    expect(preMuseStages("2026-12-14T07:50:00Z", { intern: "pulled" }).intern).toMatchObject({ status: "completed", summary: "pulled" });
  });

  it("has a job description that forbids trade ideas and orders", () => {
    const body = ruleBookBody("intern") ?? "";
    expect(body).toContain("You do not form a trading idea.");
    expect(body).toContain("You do not place, approve, or cancel an order.");
    expect(body).toContain("You never guess, fabricate or fill");
  });
});
