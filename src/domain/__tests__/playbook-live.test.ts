import { describe, expect, it } from "vitest";

import { planPlaybookLive, PLAYBOOK_LIVE_TTL_MS, type PlaybookEntryInfo } from "@/domain/playbook-live";
import { evaluateSpotRule } from "@/domain/rule-check";
import { strategyRuleSchema, type StrategyRule } from "@/domain/strategy";
import { adjudicate, parseIntent } from "@/domain/supervisor";
import { contextFor, ownerMandateContext } from "@/domain/desk";

const E1 = "11111111-1111-4111-8111-111111111111";
const E2 = "22222222-2222-4222-8222-222222222222";
const now = Date.UTC(2026, 10, 1, 3, 0);
const entry = (id: string, extra: Partial<PlaybookEntryInfo> = {}): PlaybookEntryInfo => ({ id, name: `entry ${id.slice(0, 1)}`, status: "active", venue: "kraken", ...extra });

describe("which Playbook matches reach the live desk", () => {
  it("a fresh match from an Active Kraken entry is taken", () => {
    const p = planPlaybookLive([{ id: "s1", entryId: E1, asset: "BTC", venue: "kraken", at: now - 60_000 }], new Map([[E1, entry(E1)]]), now);
    expect(p.take.get("BTC")?.signalId).toBe("s1");
    expect(p.settle).toEqual([]);
  });
  it("a match older than 60 minutes expires and is never taken late", () => {
    const p = planPlaybookLive([{ id: "s1", entryId: E1, asset: "BTC", venue: "kraken", at: now - PLAYBOOK_LIVE_TTL_MS - 1 }], new Map([[E1, entry(E1)]]), now);
    expect(p.take.size).toBe(0);
    expect(p.settle[0]?.action).toBe("expired");
  });
  it("an entry on Watch or Removed is not proposed", () => {
    const p = planPlaybookLive([{ id: "s1", entryId: E1, asset: "BTC", venue: "kraken", at: now }], new Map([[E1, entry(E1, { status: "watch" })]]), now);
    expect(p.take.size).toBe(0);
    expect(p.settle[0]?.action).toBe("skipped");
  });
  it("Kalshi stays paper only: no live order path", () => {
    const p = planPlaybookLive([{ id: "s1", entryId: E1, asset: "BTC", venue: "kalshi", at: now }], new Map([[E1, entry(E1, { venue: "kalshi" })]]), now);
    expect(p.take.size).toBe(0);
  });
  it("at most one match per coin per run: the newest", () => {
    const p = planPlaybookLive(
      [
        { id: "old", entryId: E1, asset: "BTC", venue: "kraken", at: now - 120_000 },
        { id: "new", entryId: E2, asset: "BTC", venue: "kraken", at: now - 60_000 },
      ],
      new Map([[E1, entry(E1)], [E2, entry(E2)]]),
      now,
    );
    expect(p.take.get("BTC")?.signalId).toBe("new");
    expect(p.settle.map((s) => s.id)).toEqual(["old"]);
  });
});

const rule = (extra: Record<string, unknown> = {}): StrategyRule =>
  strategyRuleSchema.parse({
    asset: "BTC", direction: "any", min_days: 1, max_days: 30, min_liquidity_usd: 0, min_volume24h_usd: 0,
    edge_floor_points: 6, max_stake_usd: 4, max_shares: 200, outcome: "auto", max_open_positions: 3,
    daily_cap_usd: 12, slippage_points: 3, notes: "", spot_edge_floor_points: 2.5, stop_loss_pct: 3.5, trailing_stop_pct: 3.5,
    ...extra,
  });
const facts = (extra: Record<string, unknown> = {}) => ({
  asset: "BTC", edgePoints: -1, calibratedPmPoints: 0, costUsd: 4, volume: 0.00005, spreadBps: 1,
  volume24hUsd: null, depthUsd: null, openPositions: 0, spentTodayCents: 0, symbolExposureCents: 0, bucketExposureCents: 0, rsi: null,
  ...extra,
});

describe("a Playbook entry replaces only the entry check, never a cap", () => {
  it("without a Playbook match, a price above the mean fails the armed rule's entry", () => {
    expect(evaluateSpotRule(rule(), facts()).pass).toBe(false);
  });
  it("an Active Playbook match supplies the entry", () => {
    expect(evaluateSpotRule(rule(), facts({ playbookEntry: { name: "x", status: "active" } })).pass).toBe(true);
  });
  it("a Watch entry does not", () => {
    expect(evaluateSpotRule(rule(), facts({ playbookEntry: { name: "x", status: "watch" } })).firstFail?.field).toBe("spot_edge_floor_points");
  });
  it("the armed rule's $4 stake still caps a Playbook order", () => {
    expect(evaluateSpotRule(rule(), facts({ costUsd: 4.5, playbookEntry: { name: "x", status: "active" } })).firstFail?.field).toBe("max_stake_usd");
  });
  it("the armed rule's $12 daily cap still caps a Playbook order", () => {
    expect(evaluateSpotRule(rule(), facts({ spentTodayCents: 1000, playbookEntry: { name: "x", status: "active" } })).firstFail?.field).toBe("daily_cap_usd");
  });
  it("the armed rule's 3 open positions still cap a Playbook order", () => {
    expect(evaluateSpotRule(rule(), facts({ openPositions: 3, playbookEntry: { name: "x", status: "active" } })).firstFail?.field).toBe("max_open_positions");
  });
  it("the minimum account balance still caps a Playbook order", () => {
    const r = evaluateSpotRule(rule({ min_account_balance_usd: 20 }), facts({
      playbookEntry: { name: "x", status: "active" },
      risk: { equityUsd: 22, freeCashUsd: 22, openWorstUsd: 2, stopPrice: null, feeRate: 0.004 },
    }));
    expect(r.firstFail?.field).toBe("risk_budget");
  });
});

describe("the Risk Supervisor accepts a Playbook entry only while Active", () => {
  const ctx = ownerMandateContext(contextFor(25, [], "floor", now, now + 365 * 86_400_000), { desk: "floor", edgeFloorPoints: 2.5, dailyCapUsd: 12, ownerCleared: true });
  const intent = (status?: string) => {
    const p = parseIntent({
      kind: "spot_buy", tempId: 25, market: "XBT/USDC spot (Kraken)", questionId: "kraken:XBT/USDC", pair: "XBT/USDC",
      limitCents: 8_000_000, volume: 0.00005, edgePoints: -1, rationale: "t", stopCents: 7_720_000, feeRate: 0.004,
      ...(status ? { playbookSignal: { entryId: E1, status } } : {}),
    });
    if (!p.ok) throw new Error(p.reason);
    return p.intent;
  };
  it("no Playbook signal: under the floor is refused", () => {
    expect(adjudicate(intent(), ctx, now).kind).not.toBe("approved");
  });
  it("an Active Playbook signal opens the entry", () => {
    expect(adjudicate(intent("active"), ctx, now).kind).toBe("approved");
  });
  it("a Removed entry does not", () => {
    expect(adjudicate(intent("removed"), ctx, now).kind).not.toBe("approved");
  });
});

import { playbookAutoOutcome, playbookModeOf, playbookPaperOnlyReason, playbookRoute } from "@/domain/playbook-live";
import { readFileSync } from "node:fs";

describe("a live Playbook match follows the holder's own mode", () => {
  it("Paper: live off means it stays paper, even with Automatic set", () => {
    expect(playbookModeOf({ liveEnabled: false, automatic: true })).toBe("paper");
    const r = playbookRoute("paper", "kraken");
    expect(r.live).toBe("paper_only");
    expect(r.mode).toBe("paper");
  });
  it("Manual: live on, Automatic off sends a proposal for the holder", () => {
    expect(playbookModeOf({ liveEnabled: true, automatic: false })).toBe("manual");
    expect(playbookRoute("manual", "kraken")).toMatchObject({ mode: "manual", live: "propose" });
  });
  it("Automatic: live on, Automatic on places one order through the normal path", () => {
    expect(playbookModeOf({ liveEnabled: true, automatic: true })).toBe("automatic");
    expect(playbookRoute("automatic", "kraken")).toMatchObject({ mode: "automatic", live: "place" });
  });
  it("Kalshi stays paper only in every mode, and the entry says why", () => {
    for (const m of ["paper", "manual", "automatic"] as const) {
      expect(playbookRoute(m, "kalshi")).toMatchObject({ mode: "paper", live: "paper_only" });
    }
    expect(playbookPaperOnlyReason("kalshi")).toContain("Kalshi has no live order path");
    expect(playbookPaperOnlyReason("kraken")).toBeNull();
  });
  it("an automatic decision settles as placed only when an order went out", () => {
    expect(playbookAutoOutcome("placed", "Sent to Kraken").action).toBe("placed");
    expect(playbookAutoOutcome("resting", "Resting").action).toBe("placed");
    expect(playbookAutoOutcome("stale_price", "Price moved").action).toBe("skipped");
    expect(playbookAutoOutcome("cap_refused", "Over the daily cap").action).toBe("skipped");
    expect(playbookAutoOutcome("already_decided", "Trading is paused or stopped").action).toBe("skipped");
  });
  it("Automatic uses the shared decision path: no Playbook-only shortcut or refusal", () => {
    const desk = readFileSync("src/lib/kraken-desk.server.ts", "utf8");
    const approval = readFileSync("src/lib/approval.functions.ts", "utf8");
    expect(desk).toContain("const decideAutomatically = input.automatic;");
    expect(desk).not.toMatch(/automatic\s*&&\s*!pb/);
    expect(approval).not.toMatch(/via === "auto" && proposal\.playbook_entry_id/);
    // The entry must still be Active at decision time, on both paths.
    expect(approval).toContain("Only an Active entry may place");
  });
});
