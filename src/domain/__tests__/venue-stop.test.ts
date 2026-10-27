import { describe, expect, it } from "vitest";

import {
  classifyKraken,
  classifyRobinhood,
  kalshiCancelAccepted,
  krakenCancelAccepted,
  parseKalshiBatchCancel,
  parseKalshiOrders,
  parseKrakenOpenOrders,
  parseRobinhoodOrders,
  robinhoodIsOpen,
  runVenueStop,
  type OpenOrderRow,
  type VenueStopAdapter,
} from "@/domain/venue-stop";

/** Response bodies copied from each venue's documented examples. */

const KRAKEN_OPEN_ORDERS = {
  open: {
    "OQCLML-BW3P3-BUCMWZ": {
      refid: "None", userref: 0, status: "open", opentm: 1688666559.8974, starttm: 0, expiretm: 0,
      descr: { pair: "XBTUSD", type: "buy", ordertype: "limit", price: "30010.0", price2: "0", leverage: "none", order: "buy 1.25000000 XBTUSD @ limit 30010.0", close: "" },
      vol: "1.25000000", vol_exec: "0.37500000", cost: "11253.7", fee: "0.00000", price: "30010.0", stopprice: "0.00000", limitprice: "0.00000", misc: "", oflags: "fciq", trades: ["TCCCTY-WE2O6-P3NB37"],
    },
    "OB5VMB-B4U2U-DK2WRW": {
      refid: "None", userref: 45326, status: "open", opentm: 1688665899.5699, starttm: 0, expiretm: 0,
      descr: { pair: "XBTUSD", type: "sell", ordertype: "stop-loss", price: "14500.0", price2: "0", leverage: "none", order: "sell 0.275 XBTUSD @ stop loss 14500.0", close: "" },
      vol: "0.27500000", vol_exec: "0.00000000", cost: "0.00000", fee: "0.00000", price: "0.00000", stopprice: "0.00000", limitprice: "0.00000", misc: "", oflags: "fciq",
    },
  },
};

const KALSHI_BATCH_CANCEL = {
  orders: [
    { order_id: "3b23c1c7-f4ef-4f0d-8b9a-9e53c61f1a0d", client_order_id: "8c35ecb3", reduced_by: "10.00", ts_ms: 1715793660456 },
    { order_id: "a6d6010d-6d5f-40a1-a7e7-5501386bb621", client_order_id: null, reduced_by: "0.00", ts_ms: null, error: { code: "not_found", message: "order not found" } },
  ],
};

const RH_ORDERS = {
  next: "https://trading.robinhood.com/api/v1/crypto/trading/orders/?cursor=abc",
  previous: null,
  results: [
    { id: "497f6eca-6276-4993-bfeb-53cbbbba6f08", account_number: "1", symbol: "BTC-USD", client_order_id: "11299b2b", side: "buy", executions: [], type: "limit", state: "open" },
    { id: "s1", account_number: "1", symbol: "ETH-USD", client_order_id: "x", side: "sell", executions: [], type: "stop_loss", state: "open" },
    { id: "f1", account_number: "1", symbol: "ETH-USD", client_order_id: "y", side: "buy", executions: [], type: "limit", state: "filled" },
  ],
};

describe("documented response parsers", () => {
  it("Kraken OpenOrders: userref 0 is no reference, a sell stop-loss is protective", () => {
    const rows = parseKrakenOpenOrders(KRAKEN_OPEN_ORDERS);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ txid: "OQCLML-BW3P3-BUCMWZ", userref: null, side: "buy", ordertype: "limit" });
    const app = { txids: new Set<string>(), userrefs: new Set([45326]), protectiveTxids: new Set<string>() };
    expect(classifyKraken(rows[0]!, app)).toBe("other");
    expect(classifyKraken(rows[1]!, app)).toBe("protective");
    expect(classifyKraken(rows[0]!, { ...app, txids: new Set(["OQCLML-BW3P3-BUCMWZ"]) })).toBe("app");
  });
  it("Kraken CancelOrder: count 1 or pending is accepted, count 0 is not", () => {
    expect(krakenCancelAccepted({ count: 1 })).toBe(true);
    expect(krakenCancelAccepted({ count: 0, pending: true })).toBe(true);
    expect(krakenCancelAccepted({ count: 0 })).toBe(false);
  });
  it("Kalshi GetOrders: only resting with remaining count; cursor carried", () => {
    const r = parseKalshiOrders({
      orders: [
        { order_id: "o1", ticker: "KXBTC-1", client_order_id: "c1", status: "resting", remaining_count_fp: "3.00" },
        { order_id: "o2", ticker: "KXBTC-1", client_order_id: "c2", status: "executed", remaining_count_fp: "0.00" },
        { order_id: "m1", ticker: "BTC-PERP", client_order_id: "c3", remaining_count: "1.50" },
      ],
      cursor: "next",
    });
    expect(r.rows.map((x) => x.id)).toEqual(["o1", "m1"]);
    expect(r.cursor).toBe("next");
    expect(parseKalshiOrders({ orders: [], cursor: "" })).toEqual({ rows: [], cursor: null });
  });
  it("Kalshi Batch Cancel (V2): per-order error text kept, missing answers fail", () => {
    const out = parseKalshiBatchCancel(KALSHI_BATCH_CANCEL, ["3b23c1c7-f4ef-4f0d-8b9a-9e53c61f1a0d", "a6d6010d-6d5f-40a1-a7e7-5501386bb621", "zzz"]);
    expect(out).toEqual([
      { id: "3b23c1c7-f4ef-4f0d-8b9a-9e53c61f1a0d", ok: true },
      { id: "a6d6010d-6d5f-40a1-a7e7-5501386bb621", ok: false, error: "order not found" },
      { id: "zzz", ok: false, error: "Kalshi returned no result for this order" },
    ]);
  });
  it("Kalshi single cancel: { order_id, reduced_by } for the same order", () => {
    expect(kalshiCancelAccepted({ order_id: "o1", client_order_id: "c", reduced_by: "2.00", ts_ms: 1 }, "o1")).toBe(true);
    expect(kalshiCancelAccepted({ order_id: "o9", reduced_by: "2.00" }, "o1")).toBe(false);
  });
  it("Robinhood Get Crypto Orders: open states only; sell stop_loss is protective", () => {
    const r = parseRobinhoodOrders(RH_ORDERS);
    expect(r.next).toContain("cursor=abc");
    const open = r.rows.filter(robinhoodIsOpen);
    expect(open.map((o) => o.id)).toEqual(["497f6eca-6276-4993-bfeb-53cbbbba6f08", "s1"]);
    const app = { ids: new Set<string>(), clientIds: new Set(["11299b2b"]) };
    expect(classifyRobinhood(open[0]!, app)).toBe("app");
    expect(classifyRobinhood(open[1]!, app)).toBe("protective");
  });
});

function adapter(over: Partial<VenueStopAdapter> & { open?: OpenOrderRow[] }): VenueStopAdapter & { calls: string[][] } {
  let open = over.open ?? [];
  const calls: string[][] = [];
  return {
    venue: "kraken",
    connected: async () => true,
    listOpen: async () => open,
    cancel: async (rows) => {
      calls.push(rows.map((r) => r.id));
      open = open.filter((o) => !rows.some((r) => r.id === o.id));
      return rows.map((r) => ({ id: r.id, ok: true }));
    },
    ...over,
    calls,
  };
}

const OPTS = { callTimeoutMs: 200, retries: 2, backoffMs: 0, now: () => new Date("2026-10-27T13:00:00Z"), sleep: async () => {} };

describe("runVenueStop", () => {
  it("cancels this app's orders, keeps protective stops, leaves the holder's own orders", async () => {
    const a = adapter({ open: [{ id: "A", cls: "app", label: "" }, { id: "S", cls: "protective", label: "" }, { id: "H", cls: "other", label: "" }] });
    const r = await runVenueStop(a, OPTS);
    expect(r).toMatchObject({ connected: true, phase: "done", found: 1, cancelled: 1, protectiveKept: 1, otherLeft: 1, failed: [] });
    expect(a.calls).toEqual([["A"]]);
  });
  it("no key: not connected, nothing listed or cancelled", async () => {
    const a = adapter({ connected: async () => false, open: [{ id: "A", cls: "app", label: "" }] });
    const r = await runVenueStop(a, OPTS);
    expect(r).toMatchObject({ connected: false, note: "not connected", found: 0, cancelled: 0, failed: [] });
    expect(a.calls).toEqual([]);
  });
  it("0 to cancel when the venue has no orders from this app", async () => {
    const r = await runVenueStop(adapter({ open: [] }), OPTS);
    expect(r).toMatchObject({ found: 0, cancelled: 0, failed: [] });
  });
  it("a refused cancel is retried, then reported with the venue's text", async () => {
    let tries = 0;
    const a = adapter({
      open: [{ id: "A", cls: "app", label: "" }],
      cancel: async (rows) => {
        tries += 1;
        return rows.map((r) => ({ id: r.id, ok: false, error: "EOrder:Unknown order" }));
      },
    });
    const r = await runVenueStop(a, OPTS);
    expect(tries).toBe(3);
    expect(r.cancelled).toBe(0);
    expect(r.failed).toEqual([{ orderId: "A", error: "EOrder:Unknown order" }]);
  });
  it("an accepted cancel that is still open on the re-read is a failure", async () => {
    const a = adapter({ open: [{ id: "A", cls: "app", label: "" }], cancel: async (rows) => rows.map((r) => ({ id: r.id, ok: true })) });
    const r = await runVenueStop(a, OPTS);
    expect(r.cancelled).toBe(0);
    expect(r.failed[0]).toMatchObject({ orderId: "A", error: "still open at the venue after the cancel was accepted" });
  });
  it("a venue that never answers times out and is reported, not hung", async () => {
    const a = adapter({ listOpen: () => new Promise<OpenOrderRow[]>(() => {}) });
    const r = await runVenueStop(a, OPTS);
    expect(r.failed[0]!.orderId).toBe("(order list)");
    expect(r.failed[0]!.error).toMatch(/no answer within/);
  });
  it("reports progress as it goes", async () => {
    const phases: string[] = [];
    await runVenueStop(adapter({ open: [{ id: "A", cls: "app", label: "" }] }), { ...OPTS, onProgress: (p) => void phases.push(p.phase) });
    expect(phases[0]).toBe("reading");
    expect(phases).toContain("cancelling");
    expect(phases).toContain("confirming");
    expect(phases.at(-1)).toBe("done");
  });
});
