import { describe, expect, it } from "vitest";

import { applyBlockers, canApply, changeLines, reentryValuesFor } from "../back2future";
import { lineStyles, windowSeries, filterSeries, type ChartSeries } from "../backtest-chart";
import type { SweepConfig } from "../exit-sweep";

const cfg: SweepConfig = { order: "taker", cancelBars: 0, stop: { kind: "pct", pct: 3 }, trail: { kind: "pct", pct: 4 }, tpPct: 7.5 };

describe("Back 2 the Future apply rules", () => {
  it("Apply live is enabled only on a passing configuration the desk can run", () => {
    expect(canApply("live", true, []).ok).toBe(true);
    expect(canApply("live", false, []).ok).toBe(false);
    expect(canApply("paper", false, []).ok).toBe(true);
    expect(canApply("live", true, ["ATR-based fixed stop"]).ok).toBe(false);
    expect(canApply("paper", false, ["ATR-based fixed stop"]).ok).toBe(false);
  });

  it("the mandatory stop rule needs both a fixed and a trailing stop %", () => {
    expect(applyBlockers("reentry", cfg, [])).toEqual([]);
    expect(applyBlockers("reentry", { ...cfg, trail: { kind: "off" } }, []).join()).toContain("trailing stop");
    expect(applyBlockers("reentry", { ...cfg, stop: { kind: "atr", mult: 2 } }, []).join()).toContain("fixed stop-loss");
    expect(applyBlockers("hedge", cfg, []).length).toBeGreaterThan(0);
  });

  it("sets stake, stops and target on every rule; a new timeframe keeps the bar count", () => {
    expect(reentryValuesFor(cfg, 60, 6, { candle_interval_minutes: 60, mean_lookback_hours: 24 }, 24)).toEqual({ max_stake_usd: 6, stop_loss_pct: 3, trailing_stop_pct: 4, take_profit_pct: 7.5 });
    const v = reentryValuesFor(cfg, 240, 6, { candle_interval_minutes: 60, mean_lookback_hours: 24 }, 24);
    expect(v["candle_interval_minutes"]).toBe(240);
    expect(v["mean_lookback_hours"]).toBe(96);
  });

  it("the confirm dialog lists stake, order types, stop, trailing, TP and timeframe", () => {
    const lines = changeLines({ max_stake_usd: 4, stop_loss_pct: 3.5, trailing_stop_pct: 3.5, take_profit_pct: 3, candle_interval_minutes: 60 }, cfg, 60, 6);
    expect(lines.map((l) => l.label)).toEqual(["Stake", "Entry order type", "Exit order types", "Stop-loss", "Trailing stop", "Take-profit", "Signal timeframe"]);
    expect(lines[0]).toEqual({ label: "Stake", from: "$4", to: "$6" });
  });
});

describe("backtest chart", () => {
  const s = (id: string, venue: ChartSeries["venue"], source: ChartSeries["source"] = "backtest"): ChartSeries => ({ id, label: id, strategy: "Re-entry", venue, assets: ["BTC"], source, points: [{ t: 0, pnl: 0 }, { t: 86_400_000, pnl: 1 }, { t: 2 * 86_400_000, pnl: 3 }] });
  it("colours by venue only; lines sharing a venue differ by dash", () => {
    const st = lineStyles([s("a", "kraken"), s("b", "kraken"), s("c", "robinhood")]);
    expect(st.get("a")!.colour).toBe("var(--venue-kraken)");
    expect(st.get("b")!.colour).toBe("var(--venue-kraken)");
    expect(st.get("a")!.dash).not.toBe(st.get("b")!.dash);
    expect(st.get("c")!.colour).toBe("var(--venue-robinhood)");
  });
  it("a backtest window ends at its own last point and is rebased to 0", () => {
    const w = windowSeries(s("a", "kraken"), "24h", 10 * 86_400_000);
    expect(w.points.at(-1)).toEqual({ t: 2 * 86_400_000, pnl: 2 });
    expect(w.tooLittle).toBe(true);
    const live = windowSeries(s("b", "kraken", "live"), "24h", 10 * 86_400_000);
    expect(live.points).toEqual([]);
  });
  it("filters by venue and source", () => {
    expect(filterSeries([s("a", "kraken"), s("b", "kalshi", "live")], { strategies: null, venues: ["kalshi"], assets: null, sources: ["live"], includeExtra: false }).map((x) => x.id)).toEqual(["b"]);
  });
});

describe("a paper-only copy can never trade real funds", () => {
  const read = (f: string) => require("node:fs").readFileSync(new URL(`../../lib/${f}`, import.meta.url), "utf8") as string;
  it("Go live refuses it and a live desk run downgrades it to paper", () => {
    expect(read("go-live.server.ts")).toMatch(/paper_only/);
    expect(read("desk-run.server.ts")).toMatch(/paper_only[\s\S]{0,200}forcePaper: true/);
  });
});

describe("backtest chart filter buttons", async () => {
  const { assetOfSymbol, strategyFilterName } = await import("@/domain/backtest-chart");
  it("same market, one asset button", () => {
    for (const [sym, want] of [["XBT/USDC", "BTC"], ["XBTUSDC", "BTC"], ["XXBTZUSD", "BTC"], ["BTC-USD", "BTC"], ["ETH", "ETH"], ["ETHUSDC", "ETH"], ["XETHZUSD", "ETH"], ["SOL", "SOL"], ["SOLUSDC", "SOL"], ["SOL/USD", "SOL"]] as const) {
      expect(assetOfSymbol(sym)).toBe(want);
    }
  });
  it("the sweep's Re-entry and the saved Re-entry strategy share a button", () => {
    expect(strategyFilterName("Re-entry")).toBe("Re-entry strategy");
    expect(strategyFilterName("Re-entry strategy")).toBe("Re-entry strategy");
    expect(strategyFilterName("Perfect Pullback strategy")).toBe("Perfect Pullback");
    expect(strategyFilterName("The Hedge Point — Order Flow Only")).toBe("The Hedge Point (Order-flow)");
    expect(strategyFilterName("My Kraken strategy")).toBe("My Kraken strategy");
  });
});
