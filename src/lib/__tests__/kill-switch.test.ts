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
  db["positions"] = [{ user_id: "u1", status: "open", protective_order_id: "STOP1" }];
  db["kill_switch_runs"] = [];
  calls.kraken = []; calls.robinhood = []; calls.poly = []; calls.notify = [];
  venue.krakenKey = true;
  venue.krakenRefuse = null;
  venue.krakenOpen = [
    { txid: "TX1", userref: 1, side: "buy", ordertype: "limit", pair: "XBTUSD", status: "open" },
    { txid: "STOP1", userref: 2001, side: "sell", ordertype: "stop-loss", pair: "ETHUSD", status: "open" },
    { txid: "MINE", userref: null, side: "buy", ordertype: "limit", pair: "SOLUSD", status: "open" },
  ];
  venue.kalshiKey = true;
  venue.kalshiOpen = [];
  venue.rhKey = true;
  venue.rhOpen = [{ id: "RH1", side: "buy", type: "limit", state: "open", symbol: "ETH-USD", clientOrderId: "p-rh" }];
  venue.stateAtFirstVenueCall = null;
}

vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => {
    let op: "select" | "update" | "insert" = "select";
    let patch: Row = {};
    let returnRows = false;
    let single = false;
    let limit = Infinity;
    const filters: { col: string; val: unknown; kind: "eq" | "in" | "neq" }[] = [];
    let inserted: Row | null = null;
    const run = () => {
      if (op === "insert") return { data: inserted, error: null };
      const rows = (db[table] ?? []).filter((r) => filters.every((f) => (f.kind === "eq" ? r[f.col] === f.val : f.kind === "neq" ? r[f.col] !== f.val : (f.val as unknown[]).includes(r[f.col]))));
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
      insert: (row: Row) => { op = "insert"; inserted = { id: `row-${(db[table] ??= []).length}`, ...row }; db[table]!.push(inserted); return q; },
      eq: (col: string, val: unknown) => { filters.push({ col, val, kind: "eq" }); return q; },
      neq: (col: string, val: unknown) => { filters.push({ col, val, kind: "neq" }); return q; },
      single: () => { single = true; return Promise.resolve(run()); },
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
/** What each venue reports, per test. Open orders vanish from the list once cancelled. */
const venue = {
  krakenKey: true as boolean,
  krakenOpen: [] as { txid: string; userref: number | null; side: "buy" | "sell"; ordertype: string; pair: string; status: string }[],
  krakenRefuse: null as string | null,
  kalshiKey: true as boolean,
  kalshiOpen: [] as { id: string; ticker: string; clientOrderId: string | null; remaining: number }[],
  rhKey: true as boolean,
  rhOpen: [] as { id: string; side: "buy" | "sell"; type: string; state: string; symbol: string; clientOrderId: string | null }[],
  /** The trading switch as the first venue call saw it. */
  stateAtFirstVenueCall: null as unknown,
};
const seeState = () => { venue.stateAtFirstVenueCall ??= db["profiles"]![0]!["trading_state"]; };
vi.mock("@/lib/kraken-credentials.server", () => ({ loadKraken: async () => (venue.krakenKey ? { key: { apiKey: "k", apiSecret: "s" } } : null) }));
vi.mock("@/lib/kraken.server", () => ({
  openOrdersDetailed: async () => { seeState(); return venue.krakenOpen.map((o) => ({ ...o })); },
  cancelOrderAccepted: async (txid: string) => {
    if (venue.krakenRefuse) throw new Error(venue.krakenRefuse);
    calls.kraken.push(txid);
    venue.krakenOpen = venue.krakenOpen.filter((o) => o.txid !== txid);
    return true;
  },
}));
vi.mock("@/lib/kalshi-credentials.server", () => ({ loadKalshi: async () => (venue.kalshiKey ? { key: { keyId: "id", pem: "pem" }, perpsEnabled: false } : null) }));
vi.mock("@/lib/kalshi-api.server", () => ({
  kalshiRestingOrders: async (_k: unknown, book: string) => { seeState(); return book === "event" ? venue.kalshiOpen : []; },
  kalshiCancelEventOrders: async () => [],
  kalshiCancelPerpsOrder: async (_k: unknown, id: string) => ({ id, ok: true }),
}));
vi.mock("@/lib/robinhood-credentials.server", () => ({ loadRobinhood: async () => (venue.rhKey ? { key: { apiKey: "a", privateKeyB64: "b" } } : null) }));
vi.mock("@/lib/robinhood-api.server", () => ({
  listOpenOrders: async () => { seeState(); return venue.rhOpen.map((o) => ({ ...o })); },
  cancelOrder: async (_k: unknown, id: string) => { calls.robinhood.push(id); venue.rhOpen = venue.rhOpen.filter((o) => o.id !== id); },
}));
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
    const kraken = r.venues.find((v) => v.venue === "kraken")!;
    expect(kraken).toMatchObject({ connected: true, found: 1, cancelled: 1, protectiveKept: 1, otherLeft: 1, failed: [] });
    expect(r.venues.find((v) => v.venue === "kalshi")).toMatchObject({ connected: true, found: 0, cancelled: 0, failed: [] });
    expect(r.venues.find((v) => v.venue === "robinhood")).toMatchObject({ connected: true, found: 1, cancelled: 1 });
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
    expect(((switchRows()[0]!["payload"] as Row)["venues"] as Row[]).map((v) => v["venue"])).toEqual(["kraken", "kalshi", "robinhood", "polymarket"]);
    expect(db["kill_switch_runs"]![0]!["overall"]).toMatch(/^All trading stopped at \d\d:\d\d:\d\d/);
    expect(calls.notify).toEqual([{ title: "Kill switch: trading stopped", kind: "trading_stopped" }]);
  });

  it("Resume sets Running again", async () => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    await applyTradingState("u1", "stopped", "kill_switch");
    const r = await applyTradingState("u1", "running", "kill_switch");
    expect(r.control.state).toBe("running");
  });
});

describe("kill switch: per venue", () => {
  beforeEach(reset);

  it("flips the switch before any venue is called", async () => {
    const { applyTradingState } = await import("@/lib/trading-state.server");
    await applyTradingState("u1", "stopped", "kill_switch");
    expect(venue.stateAtFirstVenueCall).toBe("stopped");
  });

  it("a desk run in progress places nothing after the switch", async () => {
    const { applyTradingState, isRunning } = await import("@/lib/trading-state.server");
    const placed: string[] = [];
    // The desks' loop shape: re-read the switch before each order.
    for (const pair of ["BTC", "ETH", "SOL", "ADA"]) {
      if (!(await isRunning("u1"))) break;
      placed.push(pair);
      if (pair === "ETH") await applyTradingState("u1", "stopped", "kill_switch");
    }
    expect(placed).toEqual(["BTC", "ETH"]);
  });

  it("a refused Kraken cancel is reported with Kraken's text, recorded and sent as a critical notification", async () => {
    venue.krakenRefuse = "EOrder:Unknown order";
    const { applyTradingState } = await import("@/lib/trading-state.server");
    const r = await applyTradingState("u1", "stopped", "kill_switch");
    const kraken = r.venues.find((v) => v.venue === "kraken")!;
    expect(kraken.cancelled).toBe(0);
    expect(kraken.failed).toEqual([{ orderId: "TX1", error: "EOrder:Unknown order" }]);
    expect(stateOf("p-kraken")).toBe("placed");
    expect(calls.notify.map((n) => n.title)).toContain("Kill switch: cancel failed at Kraken");
    expect(db["kill_switch_runs"]![0]!["overall"]).toBe("Stopped with errors, see below");
    expect(String((switchRows()[0]!["payload"] as Row)["detail"])).toContain("EOrder:Unknown order");
  });

  it("no stored key reads as not connected and calls nothing at that venue", async () => {
    venue.rhKey = false;
    venue.kalshiKey = false;
    const { applyTradingState } = await import("@/lib/trading-state.server");
    const r = await applyTradingState("u1", "stopped", "kill_switch");
    expect(r.venues.find((v) => v.venue === "robinhood")).toMatchObject({ connected: false, note: "not connected", found: 0, failed: [] });
    expect(r.venues.find((v) => v.venue === "kalshi")).toMatchObject({ connected: false, note: "not connected" });
    expect(calls.robinhood).toEqual([]);
    expect(calls.notify.map((n) => n.title)).not.toContain("Kill switch: cancel failed at Robinhood");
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
