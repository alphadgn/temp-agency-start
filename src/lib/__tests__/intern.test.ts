import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { collectEquityFeed, equityRow } from "@/lib/intern.server";

const NOW = Date.parse("2026-12-14T16:00:30Z");

function hourBars(symbol: string, drift: number) {
  // 60 trading days back from Friday 2026-12-11, 7 regular hours each, plus Monday's first hour.
  const out: Record<string, unknown>[] = [];
  let price = 100;
  const days: string[] = [];
  for (let d = new Date("2026-09-14T00:00:00Z"); d.getTime() <= Date.parse("2026-12-11T00:00:00Z"); d = new Date(d.getTime() + 86_400_000)) {
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) days.push(d.toISOString().slice(0, 10));
  }
  for (const day of days) {
    for (let h = 14; h <= 20; h += 1) {
      price += drift;
      out.push({ begins_at: `${day}T${h}:00:00Z`, high_price: String(price + 0.4), low_price: String(price - 0.4), close_price: String(price), volume: 1000, interpolated: false });
    }
  }
  out.push({ begins_at: "2026-12-14T14:00:00Z", high_price: String(price + 0.4), low_price: String(price - 0.4), close_price: String(price), volume: 1000, interpolated: false });
  return { symbol, historicals: out };
}

function fetchFor(opts: { quoteTime?: string; failHours?: boolean } = {}): typeof fetch {
  return async (input) => {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.includes("/quotes/")) {
      const t = opts.quoteTime ?? "2026-12-14T16:00:00Z";
      return json({ results: [
        { symbol: "SPY", bid_price: "140.00", ask_price: "140.02", venue_bid_time: t, venue_ask_time: t, trading_halted: false },
        { symbol: "QQQ", bid_price: "140.00", ask_price: "140.02", venue_bid_time: t, venue_ask_time: t, trading_halted: false },
      ] });
    }
    if (url.includes("interval=hour")) return opts.failHours ? json({}, 503) : json({ results: [hourBars("SPY", 0.1), hourBars("QQQ", 0.1)] });
    return json({ results: [] });
  };
}

const symbols = [
  { symbol: "SPY", name: "SPDR S&P 500 ETF", kind: "etf" as const },
  { symbol: "QQQ", name: "Invesco QQQ ETF", kind: "etf" as const },
  { symbol: "AMD", name: "Advanced Micro Devices", kind: "stock" as const },
];

describe("the Intern's Robinhood stock feed", () => {
  it("hands fresh symbols to the Researcher gates and reports a symbol the venue did not return", async () => {
    const { readings, errors } = await collectEquityFeed({ fetchImpl: fetchFor(), now: () => NOW, symbols });
    expect(errors).toEqual([]);
    const spy = readings.find((r) => r.asset === "SPY");
    expect(spy?.check.state).toBe("flagged"); // daily bars were empty in this feed
    expect(spy?.checklist?.checks.find((c) => c.id === "spread")?.state).toBe("pass");
    expect(spy?.checklist?.checks.find((c) => c.id === "strength")).toMatchObject({ label: "vs SPY", state: "na" });
    expect(spy?.checklist?.checks.find((c) => c.id === "futures")?.detail).toContain("Stocks and ETFs");
    const amd = readings.find((r) => r.asset === "AMD");
    expect(amd).toMatchObject({ checklist: null, input: null, verdict: null });
    expect(amd?.check.state).toBe("unavailable");
    expect(equityRow("run", amd!)).toMatchObject({ price: null, lean: "no_trade", entry_idea: null });
  });

  it("withholds an old quote so the spread gate fails closed", async () => {
    const { readings } = await collectEquityFeed({ fetchImpl: fetchFor({ quoteTime: "2026-12-11T21:00:00Z" }), now: () => NOW, symbols });
    const spy = readings.find((r) => r.asset === "SPY");
    expect(spy?.check.quoteUsable).toBe(false);
    expect(spy?.input?.bid).toBeNull();
    expect(spy?.checklist?.setup).toBe(false);
    expect(spy?.checklist?.checks.find((c) => c.id === "spread")?.state).toBe("fail");
  });

  it("makes every symbol unavailable when the bars cannot be read, with no price", async () => {
    const { readings, errors } = await collectEquityFeed({ fetchImpl: fetchFor({ failHours: true }), now: () => NOW, symbols });
    expect(errors[0]).toContain("hour bars");
    expect(readings.every((r) => r.check.state === "unavailable" && r.checklist === null)).toBe(true);
  });

  it("imports no order, paper, proposal or credential code", () => {
    const banned = /paper|approval|proposal|positions|credential|confirm|order|desk|funds|go-live|trading-state|execute|robinhood-api|robinhood-mcp|robinhood\.server|kraken\.server|bell-offering|trade-idea/i;
    for (const file of ["src/lib/intern.server.ts", "src/domain/intern.ts", "src/domain/robinhood-public.ts", "src/domain/equity-scan.ts", "src/domain/equity-watchlist.ts"]) {
      const imports = [...readFileSync(file, "utf8").matchAll(/(?:from|import\()\s*["']([^"']+)["']/g)].map((m) => m[1] ?? "");
      expect(imports.filter((p) => banned.test(p)), file).toEqual([]);
    }
  });
});
