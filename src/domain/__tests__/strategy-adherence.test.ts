import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { evaluateSpotRule, governingSpotRule, type SpotFacts } from "@/domain/rule-check";
import { matchRule, strategyRuleSchema, type MarketFacts, type StrategyRule } from "@/domain/strategy";
import { presetRules, PRESETS } from "@/domain/presets";

const rule = (over: Partial<StrategyRule> = {}): StrategyRule =>
  strategyRuleSchema.parse({
    asset: "BTC", direction: "any", min_days: 1, max_days: 30, min_liquidity_usd: 10_000,
    min_volume24h_usd: 2_500, edge_floor_points: 6, max_stake_usd: 50, max_shares: 200,
    outcome: "auto", max_open_positions: 3, daily_cap_usd: 150, slippage_points: 3, slippage_bps: 50,
    notes: "", max_symbol_exposure_usd: 100, max_bucket_exposure_usd: 75, spot_edge_floor_points: 1.5,
    stop_loss_pct: 5, trailing_stop_pct: 5,
    ...over,
  });

const spot = (over: Partial<SpotFacts> = {}): SpotFacts => ({
  asset: "XBT/USD", edgePoints: 2, calibratedPmPoints: 6, costUsd: 29, volume: 0.0005,
  spreadBps: 10, volume24hUsd: 1_000_000, depthUsd: 500_000, openPositions: 0, spentTodayCents: 0,
  symbolExposureCents: 0, bucketExposureCents: 0, ...over,
});

const blockedBy = (r: StrategyRule, f: SpotFacts) => evaluateSpotRule(r, f).firstFail?.field;

describe("spot: every field gates the trade", () => {
  it("passes a trade inside every limit", () => {
    expect(evaluateSpotRule(rule(), spot()).pass).toBe(true);
  });
  it("asset", () => expect(blockedBy(rule({ asset: "ETH" }), spot())).toBe("asset"));
  it("stop_loss: no stop-loss and no trailing stop", () => expect(blockedBy(rule({ stop_loss_pct: null, trailing_stop_pct: null }), spot())).toBe("stop_loss"));
  it("spot_edge_floor_points", () => expect(blockedBy(rule(), spot({ edgePoints: 0.8 }))).toBe("spot_edge_floor_points"));
  it("edge_floor_points scales the spot floor when no spot floor is set", () =>
    expect(blockedBy(rule({ spot_edge_floor_points: null, edge_floor_points: 12 }), spot({ edgePoints: 2.5 }))).toBe("spot_edge_floor_points"));
  it("max_stake_usd", () => expect(blockedBy(rule(), spot({ costUsd: 51 }))).toBe("max_stake_usd"));
  it("max_shares", () => expect(blockedBy(rule({ max_shares: 1 }), spot({ volume: 2 }))).toBe("max_shares"));
  it("daily_cap_usd", () => expect(blockedBy(rule(), spot({ spentTodayCents: 13_000 }))).toBe("daily_cap_usd"));
  it("max_open_positions", () => expect(blockedBy(rule(), spot({ openPositions: 3 }))).toBe("max_open_positions"));
  it("slippage_bps", () => expect(blockedBy(rule(), spot({ spreadBps: 80 }))).toBe("slippage_bps"));
  it("min_volume24h_usd", () => expect(blockedBy(rule(), spot({ volume24hUsd: 1_000 }))).toBe("min_volume24h_usd"));
  it("min_liquidity_usd", () => expect(blockedBy(rule(), spot({ depthUsd: 5_000 }))).toBe("min_liquidity_usd"));
  it("unknown volume or depth never passes a floor", () => {
    expect(blockedBy(rule(), spot({ volume24hUsd: null }))).toBe("min_volume24h_usd");
    expect(blockedBy(rule(), spot({ depthUsd: null }))).toBe("min_liquidity_usd");
  });
  it("max_symbol_exposure_usd", () => expect(blockedBy(rule(), spot({ symbolExposureCents: 8_000 }))).toBe("max_symbol_exposure_usd"));
  it("max_bucket_exposure_usd", () => expect(blockedBy(rule(), spot({ bucketExposureCents: 5_000 }))).toBe("max_bucket_exposure_usd"));
  it("direction, outcome and days are reported as n/a on spot, never silently skipped", () => {
    const ev = evaluateSpotRule(rule({ direction: "above", outcome: "yes" }), spot());
    for (const f of ["direction", "outcome", "min_days/max_days"]) {
      expect(ev.checks.find((c) => c.field === f)?.pass).toBeNull();
    }
  });
  it("writes value against limit for every check", () => {
    const text = evaluateSpotRule(rule(), spot({ edgePoints: 0.8 })).checks.map((c) => c.text).join(", ");
    expect(text).toContain("dip 0.80% below the mean (entry both) < 1.5% floor ✗");
    expect(text).toContain("open 0/3 ✓");
  });
  it("rule order: the first rule naming an asset governs it", () => {
    const g = governingSpotRule([rule({ max_stake_usd: 10 }), rule({ max_stake_usd: 500 })], "XBT");
    expect(g?.index).toBe(0);
    expect(blockedBy(g!.rule, spot())).toBe("max_stake_usd");
  });
});

describe("prediction market: every field gates the trade", () => {
  const facts = (over: Partial<MarketFacts> = {}): MarketFacts => ({
    symbol: "BTC", direction: "above", daysToExpiry: 5, liquidityUsd: 50_000, volume24hUsd: 10_000,
    spreadCents: 1, depthUsd: 50_000, ...over,
  });
  const miss = (r: StrategyRule[], f: MarketFacts) => {
    const m = matchRule(r, f);
    return "rule" in m ? null : m.reason;
  };
  it("asset", () => expect(miss([rule({ asset: "ETH" })], facts())).toMatch(/no rule covers BTC/));
  it("direction", () => expect(miss([rule({ direction: "below" })], facts())).toMatch(/wants below/));
  it("min_days / max_days", () => {
    expect(miss([rule({ min_days: 10 })], facts())).toMatch(/window/);
    expect(miss([rule({ max_days: 2 })], facts())).toMatch(/window/);
  });
  it("min_liquidity_usd", () => expect(miss([rule()], facts({ liquidityUsd: 100 }))).toMatch(/liquidity/));
  it("min_volume24h_usd", () => expect(miss([rule()], facts({ volume24hUsd: 100 }))).toMatch(/volume/));
  it("slippage_points", () => expect(miss([rule()], facts({ spreadCents: 9 }))).toMatch(/slippage/));
  it("rule order: a later, looser rule never rescues a market the first rule refused", () => {
    const m = matchRule([rule({ min_liquidity_usd: 1_000_000 }), rule({ min_liquidity_usd: 0 })], facts());
    expect("rule" in m).toBe(false);
    expect((m as { index?: number }).index).toBe(0);
  });
  it("outcome, edge, shares, stake, caps and exposure are checked in the desk and at decision", () => {
    const desk = readFileSync(new URL("../../lib/desk-run.server.ts", import.meta.url), "utf8");
    expect(desk).toContain('rule.outcome !== "auto" && market.assessment.outcome !== rule.outcome');
    const approval = readFileSync(new URL("../../lib/approval.functions.ts", import.meta.url), "utf8");
    expect(approval).toContain("decisionTimeRuleFailure");
    expect(approval).toMatch(/p\.size > rule\.max_shares/);
    expect(approval).toMatch(/edge < rule\.edge_floor_points/);
  });
});

describe("exactly one armed strategy", () => {
  it("arming goes through one atomic database step, never two separate writes", () => {
    const src = readFileSync(new URL("../../lib/strategy.functions.ts", import.meta.url), "utf8");
    expect(src.match(/rpc\("arm_strategy"/g)?.length).toBe(2);
    expect(src).not.toMatch(/armed:\s*true/);
  });

  it("arming B disarms A (arm_strategy semantics)", () => {
    // Mirror of public.arm_strategy: stand every other row down, arm the one named.
    const rows = [{ id: "A", user: "u", armed: true }, { id: "B", user: "u", armed: false }, { id: "C", user: "v", armed: true }];
    const arm = (user: string, id: string) => {
      if (!rows.some((r) => r.id === id && r.user === user)) return false;
      for (const r of rows) if (r.user === user) r.armed = r.id === id;
      return true;
    };
    expect(arm("u", "B")).toBe(true);
    expect(rows.filter((r) => r.user === "u" && r.armed).map((r) => r.id)).toEqual(["B"]);
    expect(rows.find((r) => r.id === "C")?.armed).toBe(true);
    expect(arm("u", "C")).toBe(false);
  });

  it("no strategy armed means no proposal and a logged 'no strategy armed'", async () => {
    vi.resetModules();
    vi.doMock("@/lib/holder-policy.server", () => ({ holderEntryProblem: async () => null }));
    vi.doMock("@/lib/trading-state.server", () => ({
      readTradingControl: async () => ({ state: "running", automatic: false }),
      isRunning: async () => true,
    }));
    const inserts: unknown[] = [];
    const table = (name: string) => {
      const data =
        name === "profiles" ? { approval_email: null, live_enabled: false }
        : name === "strategies" ? []
        : name === "assignments" ? [{ temp_id: 25, job: "copilot" }]
        : [];
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq", "order", "limit", "in"]) q[m] = () => q;
      q["maybeSingle"] = async () => ({ data, error: null });
      q["then"] = (res: (v: unknown) => unknown) => res({ data, error: null });
      q["insert"] = async (rows: unknown) => { inserts.push(rows); return { error: null }; };
      return q;
    };
    const supabase = { from: table } as never;
    const { runDeskFor } = await import("@/lib/desk-run.server");
    const out = await runDeskFor({ supabase, userId: "u", mode: "live", now: 1_000, origin: "http://x", venue: "both" });
    expect(out.proposed).toBe(0);
    expect(out.notes.join(" ")).toContain("no strategy armed");
    expect(JSON.stringify(inserts)).toContain("no strategy armed");
    vi.doUnmock("@/lib/trading-state.server");
    vi.doUnmock("@/lib/holder-policy.server");
    // A fresh module graph is imported here; on a loaded runner that alone can exceed 5s.
  }, 30_000);
});

describe("Kraken and Robinhood share one rule evaluator", () => {
  it("both desks call evaluateSpotRule and governingSpotRule and neither keeps its own cap check", () => {
    for (const f of ["kraken-desk.server.ts", "robinhood-desk.server.ts"]) {
      const src = readFileSync(new URL(`../../lib/${f}`, import.meta.url), "utf8");
      expect(src).toContain('from "@/domain/rule-check"');
      expect(src).toContain("evaluateSpotRule(rule,");
      expect(src).toContain("governingSpotRule(strategy.rules");
      expect(src).not.toContain("capBreach(");
    }
  });
});

describe("Re-entry naming", () => {
  it("house strategies are the Re-entry family, with the default first", () => {
    expect(PRESETS.balanced.name).toBe("Re-entry strategy");
    expect(PRESETS.cautious.name).toBe("Re-entry strategy: deeper dip (2%)");
    expect(PRESETS.aggressive.name).toBe("Re-entry strategy: shallow dip (1%)");
    expect(presetRules("balanced")[0]?.spot_edge_floor_points).toBe(1.5);
  });
});
