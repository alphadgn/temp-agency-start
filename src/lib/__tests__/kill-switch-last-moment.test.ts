import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isHaltedWrite, isTradingHalted, TradingHaltedError } from "@/domain/kill-switch";

/**
 * The last-seconds gap. A Stop that lands after Kraken's validate=true
 * pre-check and before AddOrder must send nothing: the switch is re-read inside
 * the send function itself, immediately before the request leaves.
 */

let tradingState: "running" | "paused" | "stopped" = "running";

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    rpc: async () => ({ data: null, error: null }),
    from: () => {
      const q: Record<string, unknown> = {
        select: () => q,
        eq: () => q,
        maybeSingle: async () => ({
          data: { trading_state: tradingState, trading_state_changed_at: "2026-11-01T00:00:00Z", automatic: false, automatic_notices: false },
          error: null,
        }),
      };
      return q;
    },
  },
}));

const spec = { krakenName: "XXBTZUSD", canonicalId: "XBTUSD", base: "XBT", quote: "USD", pairDecimals: 1, lotDecimals: 8, orderMin: 0.00005, tickSize: 0.1 };
const req = { spec, volume: 0.0001, limitPrice: 60000, userref: 42, accountLabel: "test" };
const key = { apiKey: "k", apiSecret: Buffer.from("secret").toString("base64") };

interface Sent { endpoint: string; validate: boolean }
let sent: Sent[] = [];

beforeEach(() => {
  tradingState = "running";
  sent = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body?: string }) => {
    const endpoint = String(url).split("/").pop() ?? "";
    const body = new URLSearchParams(init?.body ?? "");
    sent.push({ endpoint, validate: body.get("validate") === "true" });
    // Kraken's documented AddOrder reply shape.
    const result = body.get("validate") === "true"
      ? { descr: { order: "buy 0.00010000 XBTUSD @ limit 60000.0" } }
      : { descr: { order: "buy 0.00010000 XBTUSD @ limit 60000.0" }, txid: ["OABCDE-FGHIJ-KLMNOP"] };
    return new Response(JSON.stringify({ error: [], result }), { status: 200, headers: { "content-type": "application/json" } });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("Kraken: Stop between the pre-check and AddOrder", () => {
  it("sends nothing after the pre-check when Stop lands in between", async () => {
    const { preflightOrder, placeSpotOrder } = await import("@/lib/kraken.server");
    const { switchGate } = await import("@/lib/trading-state.server");

    const pre = await preflightOrder(req, key);
    expect(pre.ok).toBe(true);
    expect(sent).toEqual([{ endpoint: "AddOrder", validate: true }]);

    tradingState = "stopped"; // the holder presses Stop here

    await expect(placeSpotOrder(req, key, switchGate("holder-1"))).rejects.toBeInstanceOf(TradingHaltedError);
    // Only the validate=true pre-check ever left: no real AddOrder.
    expect(sent).toEqual([{ endpoint: "AddOrder", validate: true }]);
  });

  it("Pause also stops it", async () => {
    const { placeSpotOrder } = await import("@/lib/kraken.server");
    const { switchGate } = await import("@/lib/trading-state.server");
    tradingState = "paused";
    await expect(placeSpotOrder(req, key, switchGate("holder-1"))).rejects.toSatisfy(isTradingHalted);
    expect(sent).toEqual([]);
  });

  it("sends AddOrder when the switch is still Running", async () => {
    const { placeSpotOrder } = await import("@/lib/kraken.server");
    const { switchGate } = await import("@/lib/trading-state.server");
    const placed = await placeSpotOrder(req, key, switchGate("holder-1"));
    expect(placed.txid).toBe("OABCDE-FGHIJ-KLMNOP");
    expect(sent).toEqual([{ endpoint: "AddOrder", validate: false }]);
  });
});

describe("Robinhood: the gate runs inside placeLimitBuy", () => {
  it("never posts the order when the switch is stopped", async () => {
    const { placeLimitBuy } = await import("@/lib/robinhood-api.server");
    const { switchGate } = await import("@/lib/trading-state.server");
    tradingState = "stopped";
    const rhKey = { apiKey: "rh", privateKeyB64: Buffer.alloc(32, 1).toString("base64") };
    await expect(
      placeLimitBuy(rhKey, { clientOrderId: "p1", symbol: "BTC-USD", quantity: 0.001, limitPrice: 60000 }, switchGate("holder-1")),
    ).rejects.toSatisfy(isTradingHalted);
    expect(sent).toEqual([]);
  });
});

describe("the database guard's refusal is recognised", () => {
  it("matches the trigger's message", () => {
    expect(isHaltedWrite({ message: "trading_halted: trading is stopped for this holder, the order cannot be recorded as placed" })).toBe(true);
    expect(isHaltedWrite({ message: "duplicate key" })).toBe(false);
    expect(isHaltedWrite(null)).toBe(false);
  });
});

describe("every venue send function requires the gate", () => {
  it("the gate is called before the request in each send function", async () => {
    const { readFileSync } = await import("node:fs");
    const kraken = readFileSync("src/lib/kraken.server.ts", "utf8");
    const k = kraken.slice(kraken.indexOf("export async function placeSpotOrder"));
    expect(k.indexOf("await beforeSend()")).toBeGreaterThan(-1);
    expect(k.indexOf("await beforeSend()")).toBeLessThan(k.indexOf('privatePost'));

    const rh = readFileSync("src/lib/robinhood-api.server.ts", "utf8");
    const r = rh.slice(rh.indexOf("export async function placeLimitBuy"));
    expect(r.indexOf("await beforeSend()")).toBeGreaterThan(-1);
    expect(r.indexOf("await beforeSend()")).toBeLessThan(r.indexOf('"POST"'));

    const clob = readFileSync("src/lib/clob.server.ts", "utf8");
    const c = clob.slice(clob.indexOf("export async function placeLimitBuy"));
    expect(c.indexOf("await args.beforeSend()")).toBeGreaterThan(-1);
    expect(c.indexOf("await args.beforeSend()")).toBeLessThan(c.indexOf("`${CLOB}/order`"));
  });
});
