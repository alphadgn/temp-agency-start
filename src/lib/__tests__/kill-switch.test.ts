import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { allowsNewTrades, cancelRouteOf, stateChangeDetail } from "@/domain/kill-switch";
import { severityOf } from "@/domain/notifications";

/**
 * The kill switch: Pause stops new trades, Stop also cancels this app's open
 * orders at every venue, both land mid-run, and protective exits never read it.
 */

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const calls = { kraken: [] as string[], robinhood: [] as string[], poly: [] as string[], notify: [] as { title: string; kind: string }[] };

function reset() {
  db["profiles"] = [{ id: "u1", trading_state: "running", trading_state_changed_at: null, automatic: true, automatic_notices: true }];
  db["employment_events"] = [{ user_id: "u1", temp_id: 7, type: "hired" }];
  const base = { user_id: "u1", temp_id: 7, condition_id: null, outcome: "spot", limit_cents: 100, size: 1, model_cents: null, venue_cents: null, edge_points: null, strategy_id: null, rule_index: null, userref: 1 };
  db["proposals"] = [
    { ...base, id: "p-pending", question: "waiting", state: "pending", venue: "kraken", mode: "live", order_id: null, venue_order_id: null },
    { ...base, id: "p-kraken", question: "BTC at Kraken", state: "placed", venue: "kraken", mode: "live", order_id: "TX1", venue_order_id: "TX1" },
    { ...base, id: "p-rh", question: "ETH at Robinhood", state: "resting", venue: "robinhood", mode: "live", order_id: "RH1", venue_order_id: "RH1" },
    { ...base, id: "p-poly", question: "Will BTC close above?", state: "placed", venue: null, mode: "live", order_id: "PM1", venue_order_id: null, outcome: "yes" },
    { ...base, id: "p-paper", question: "PAPER buy", state: "filled", venue: "kraken", mode: "paper", order_id: null, venue_order_id: null },
  ];
  calls.kraken = []; calls.robinhood = []; calls.poly = []; calls.notify = [];
}

vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => {
    let op: "select" | "update" | "insert" = "select";
    let patch: Row = {};
    let returnRows = false;
    let single = false;
    let limit = Infinity;
    const filters: { col: string; val: unknown; kind: "eq" | "in" }[] = [];
    const run = () => {
      const rows = (db[table] ?? []).filter((r) => filters.every((f) => (f.kind === "eq" ? r[f.col] === f.val : (f.val as unknown[]).includes(r[f.col]))));
      if (op === "update") {
        rows.forEach((r) => Object.assign(r, patch));
        return { data: returnRows ? rows.map((r) => ({ ...r })) : null, error: null };
      }
      const out = rows.slice(0, limit).map((r) => ({ ...r }));
      return { data: single ? out[0] ?? null : out, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => { if (op === "update") returnRows = true; return q; },
      update: (p: Row) => { op = "update"; patch = p; return q; },
      insert: (row: Row) => { op = "insert"; (db[table] ??= []).push(row); return Promise.resolve({ error: null }); },
      eq: (col: string, val: unknown) => { filters.push({ col, val, kind: "eq" }); return q; },
      in: (col: string, val: unknown[]) => { filters.push({ col, val, kind: "in" }); return q; },
      order: () => q,
      limit: (n: number) => { limit = n; return q; },
      maybeSingle: () => { single = true; return Promise.resolve(run()); },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return q;
  };
  return { supabaseAdmin: { from } };
});
vi.mock("@/lib/proposals.server", () => ({
  proposalEvent: (a: Row) => a,
  ledgerRow: ({ userId, event }: { userId: string; event: Row }) => ({ user_id: userId, temp_id: event["tempId"], type: event["type"], payload: event }),
}));
vi.mock("@/lib/kraken-credentials.server", () => ({ loadKraken: async () => ({ key: { apiKey: "k", apiSecret: "s" } }) }));
vi.mock("@/lib/kraken.server", () => ({ cancelOwnOrder: async (txid: string) => { calls.kraken.push(txid); return { ok: true, detail: "" }; } }));
vi.mock("@/lib/robinhood-credentials.server", () => ({ loadRobinhood: async () => ({ key: { apiKey: "a", privateKeyB64: "b" } }) }));
vi.mock("@/lib/robinhood-api.server", () => ({ cancelOrder: async (_k: unknown, id: string) => { calls.robinhood.push(id); } }));
vi.mock("@/lib/credentials.server", () => ({ loadCredentials: async () => ({ creds: {}, address: "0x0" }) }));
vi.mock("@/lib/clob.server", () => ({ cancelOrder: async ({ orderId }: { orderId: string }) => { calls.poly.push(orderId); return { ok: true, detail: "" }; } }));
vi.mock("@/lib/notify.server", () => ({ notify: async (_u: string, n: { title: string; event: { kind: string } }) => { calls.notify.push({ title: n.title, kind: n.event.kind }); } }));

const stateOf = (id: string) => db["proposals"]!.find((p) => p["id"] === id)!["state"];
const switchRows = () => db["employment_events"]!.filter((e) => e["type"] === "trading_state");

describe("kill switch: pure parts", () => {
  it("routes each open order to the venue it lives at; paper never reaches a venue", () => {
    expect(cancelRouteOf({ venue: "kraken", mode: "live" })).toBe("kraken");
    expect(cancelRouteOf({ venue: "robinhood", mode: "live" })).toBe("robinhood");
    expect(cancelRouteOf({ venue: null })).toBe("polymarket");
    expect(cancelRouteOf({ venue: "kraken", mode: "paper" })).toBe("none");
    expect(cancelRouteOf({ venue: "kalshi", mode: "live" })).toBe("unsupported");
  });
  it("only Running allows new trades", () => {
    expect(allowsNewTrades("running")).toBe(true);
    expect(allowsNewTrades("paused")).toBe(false);
    expect(allowsNewTrades("stopped")).toBe(false);
  });
  it("a Stop is a critical notification", () => {
    expect(severityOf({ kind: "trading_stopped" })).toBe("critical");
  });
  it("the record line names the Kill switch and the counts", () => {
    expect(stateChangeDetail({ state: "stopped", via: "kill_switch", expired: 1, cancelled: 3, cancelFailures: [] })).toContain("Kill switch: trading stopped");
  });
});

describe("kill switch: the server path", () => {
  beforeEach(reset);

  it("Pause stops new trades and expires waiting proposals, but cancels nothing", async () => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    const r = await applyTradingState("u1", "paused");
    expect(r.control.state).toBe("paused");
    expect(r.expired).toBe(1);
    expect(r.cancelled).toBe(0);
    expect(calls.kraken.length + calls.robinhood.length + calls.poly.length).toBe(0);
    expect(stateOf("p-kraken")).toBe("placed");
    expect(calls.notify).toHaveLength(0);
  });

  it("Stop cancels open orders at Kraken, Robinhood and the prediction market, logs it and notifies", async () => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    const r = await applyTradingState("u1", "stopped", "kill_switch");
    expect(r.control.state).toBe("stopped");
    expect(calls.kraken).toEqual(["TX1"]);
    expect(calls.robinhood).toEqual(["RH1"]);
    expect(calls.poly).toEqual(["PM1"]);
    expect(r.cancelled).toBe(3);
    expect(r.cancelFailures).toEqual([]);
    expect(stateOf("p-kraken")).toBe("cancelled");
    expect(stateOf("p-rh")).toBe("cancelled");
    expect(stateOf("p-poly")).toBe("cancelled");
    expect(stateOf("p-paper")).toBe("filled");
    expect(switchRows()).toHaveLength(1);
    expect((switchRows()[0]!["payload"] as Row)["via"]).toBe("kill_switch");
    expect(calls.notify).toEqual([{ title: "Kill switch: trading stopped", kind: "trading_stopped" }]);
  });

  it("Resume sets Running again", async () => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    await applyTradingState("u1", "stopped", "kill_switch");
    const r = await applyTradingState("u1", "running", "kill_switch");
    expect(r.control.state).toBe("running");
  });
});

describe("kill switch: lands mid-run, never blocks protective exits", () => {
  const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  it.each(["kraken-desk.server.ts", "robinhood-desk.server.ts", "pullback-desk.server.ts", "short-desk.server.ts", "hedge-point-desk.server.ts", "desk-run.server.ts"])(
    "%s re-reads the switch inside its run before proposing",
    (f) => {
      expect(src(f)).toMatch(/if \(!\(await isRunning\(userId\)\)\)/);
    },
  );
  it("confirmCore re-reads the switch before placing", () => {
    expect(src("approval.functions.ts")).toMatch(/if \(!\(await isRunning\(proposal\.user_id\)\)\)/);
  });
  it.each(["positions.server.ts", "kraken-exits.server.ts", "robinhood-exits.server.ts"])("%s never reads the trading switch", (f) => {
    expect(src(f)).not.toMatch(/trading-state|trading_state|isRunning/);
  });
});
