import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  applySendBackVerdict,
  canViewThinkTankReports,
  failureTotalForStrike,
  filterAdmittedScanAssets,
  findingKeyForAsset,
  isFindingBlockedFromThinkTank,
  museToolDenied,
  scoreShadowIndicators,
  scrubMusePayload,
  thinkTankCycleSlot,
  thinkTankReportAudience,
  validateLiveIndicatorScorecard,
} from "@/domain/muse-qc";

const at = "2026-11-07T04:00:00.000Z";

describe("think tank cycle slot", () => {
  it("opens the London bell 10 minutes prior, including a Saturday", () => {
    expect(thinkTankCycleSlot(Date.parse("2026-12-12T07:49:00.000Z")).slotKey).toBe("new_york@2026-12-11T14:30:00.000Z");
    const opened = thinkTankCycleSlot(Date.parse("2026-12-12T07:50:00.000Z"));
    expect(opened.slotKey).toBe("london@2026-12-12T08:00:00.000Z");
    expect(opened.leadMinutes).toBe(10);
    expect(opened.triggerAt).toBe("2026-12-12T07:50:00.000Z");
    expect(opened.session).toBe("london");
    expect(opened.includesWeekendsAndHolidays).toBe(true);
    expect(thinkTankCycleSlot(Date.parse("2026-12-12T14:20:00.000Z")).slotKey).toBe("new_york@2026-12-12T14:30:00.000Z");
  });
});

describe("2-strike exclusion", () => {
  it("strikes on the second consecutive or concurrent failure and keeps the row", () => {
    const first = applySendBackVerdict(0, at);
    expect(first).toMatchObject({ status: "sent_back", failCount: 1, blockedFromReentry: false, strickenAt: null, preservedForBacktesting: true });
    const second = applySendBackVerdict(first.failCount, at);
    expect(second).toMatchObject({
      status: "stricken_backtest_only",
      failCount: 2,
      blockedFromReentry: true,
      strickenAt: at,
      preservedForBacktesting: true,
    });
    expect(failureTotalForStrike([1, 1])).toBe(2);
    expect(applySendBackVerdict(failureTotalForStrike([1]), at).blockedFromReentry).toBe(true);
  });

  it("blocks a stricken finding from the scan and leaves it queryable by key", () => {
    const blocked = new Set([findingKeyForAsset("btc")]);
    expect(isFindingBlockedFromThinkTank(findingKeyForAsset("BTC"), blocked)).toBe(true);
    expect(isFindingBlockedFromThinkTank(findingKeyForAsset("ETH"), blocked)).toBe(false);
    const filtered = filterAdmittedScanAssets([{ asset: "BTC" }, { asset: "ETH" }], blocked);
    expect(filtered.admitted.map((row) => row.asset)).toEqual(["ETH"]);
    expect(filtered.held.map((row) => row.asset)).toEqual(["BTC"]);
    const research = readFileSync("src/lib/scan-research.server.ts", "utf8");
    const pipeline = readFileSync("src/domain/scan-pipeline.ts", "utf8");
    expect(research).toContain("isFindingBlockedFromThinkTank");
    expect(pipeline).toContain("isFindingBlockedFromThinkTank");
    expect(research).not.toContain(".delete(");
    expect(pipeline).not.toContain(".delete(");
  });
});

describe("live indicator scorecard", () => {
  it("requires all six metrics and trades_opened 0", () => {
    const good = {
      win_rate: 0.5,
      realized_pnl: 1.25,
      drawdown: 0.4,
      stop_loss_hit_rate: 0.1,
      take_profit_hit_rate: 0.2,
      execution_vs_signal_slippage: 0.01,
      baseline_delta: 0.25,
      trades_opened: 0,
      evaluated_at: at,
    };
    expect(validateLiveIndicatorScorecard(good).ok).toBe(true);
    expect(validateLiveIndicatorScorecard({ ...good, trades_opened: 1 }).ok).toBe(false);
    expect(validateLiveIndicatorScorecard({ ...good, trades_opened: undefined }).ok).toBe(false);
    const shadow = scoreShadowIndicators(
      [
        { markDelta: 2, stopTouched: false, targetTouched: true, signalPrice: 100, markPrice: 101 },
        { markDelta: -1, stopTouched: true, targetTouched: false, signalPrice: 100, markPrice: 99 },
      ],
      0.5,
      at,
    );
    expect(shadow.trades_opened).toBe(0);
    expect(shadow.win_rate).toBe(0.5);
    expect(shadow.realized_pnl).toBe(1);
    expect(shadow.drawdown).toBe(1);
    expect(shadow.stop_loss_hit_rate).toBe(0.5);
    expect(shadow.take_profit_hit_rate).toBe(0.5);
    expect(shadow.execution_vs_signal_slippage).toBeCloseTo(0.01);
    expect(shadow.baseline_delta).toBeCloseTo(0.5);
    expect(validateLiveIndicatorScorecard(shadow).ok).toBe(true);
  });
});

describe("cycle report visibility", () => {
  it("allows admin, super_admin, and holders with at least 10 TEMP NFTs", () => {
    expect(canViewThinkTankReports({ authenticated: false, role: null, heldTemps: 12 })).toBe(false);
    expect(canViewThinkTankReports({ authenticated: true, role: null, heldTemps: 9 })).toBe(false);
    expect(canViewThinkTankReports({ authenticated: true, role: "support", heldTemps: 9 })).toBe(false);
    expect(canViewThinkTankReports({ authenticated: true, role: null, heldTemps: null })).toBe(false);
    expect(canViewThinkTankReports({ authenticated: true, role: null, heldTemps: 10 })).toBe(true);
    expect(canViewThinkTankReports({ authenticated: true, role: "admin", heldTemps: 0 })).toBe(true);
    expect(canViewThinkTankReports({ authenticated: true, role: "super_admin", heldTemps: null })).toBe(true);
    const gate = readFileSync("src/lib/think-tank-reports.server.ts", "utf8");
    expect(gate).toContain("canViewThinkTankReports");
    expect(gate).toContain("holderTempCount");
    expect(gate).toContain("Not found");
  });
});

describe("muse tool denylist", () => {
  it("refuses order, strategy write, delete, and raw SQL tools", () => {
    expect(museToolDenied("place_order", {})).toBeTruthy();
    expect(museToolDenied("setTradingState", {})).toBeTruthy();
    expect(museToolDenied("saveReentryVersioned", {})).toBeTruthy();
    expect(museToolDenied("list_recommendations", { sql: "drop table" })).toBeTruthy();
    expect(museToolDenied("list_think_tank_cycles", { limit: 10 })).toBeNull();
    expect(scrubMusePayload({ note: "desk 0xabc123456789", email: "a@b.co" })).toEqual({ note: "desk [redacted]" });
  });
});

describe("cycle report audience", () => {
  it("is admins plus holders with 10 or more TEMPs, each once; fewer or an unread count gets nothing", () => {
    const audience = thinkTankReportAudience(["admin-1"], [
      { user_id: "ten", held_count: 10 },
      { user_id: "nine", held_count: 9 },
      { user_id: "unread", held_count: null },
      { user_id: "admin-1", held_count: 25 },
    ]);
    expect(audience.sort()).toEqual(["admin-1", "ten"]);
  });
});
