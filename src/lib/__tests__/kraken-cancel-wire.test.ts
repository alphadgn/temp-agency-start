import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The kill switch's Kraken path on the wire: OpenOrders and CancelOrder are
 * signed private POSTs, and the replies are read exactly as Kraken documents
 * them (docs.kraken.com: get-open-orders, cancel-order).
 */

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: async () => ({ data: null, error: new Error("no db in test") }) },
}));

const key = { apiKey: "test-key", apiSecret: Buffer.from("secret-bytes-for-test").toString("base64") };
const seen: { url: string; body: string; headers: Record<string, string> }[] = [];

function reply(json: unknown) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: { body: string; headers: Record<string, string> }) => {
    seen.push({ url, body: init.body, headers: init.headers });
    return new Response(JSON.stringify(json), { status: 200, headers: { "content-type": "application/json" } });
  }));
}

afterEach(() => {
  vi.unstubAllGlobals();
  seen.length = 0;
});

describe("Kraken cancel path against the documented replies", () => {
  it("OpenOrders: the documented open map becomes rows with userref, side and order type", async () => {
    reply({
      error: [],
      result: {
        open: {
          "OQCLML-BW3P3-BUCMWZ": { refid: null, userref: 0, status: "open", opentm: 1688666559.8974, descr: { pair: "XBTUSD", type: "buy", ordertype: "limit", price: "30010.0" }, vol: "1.25000000", vol_exec: "0.37500000" },
          "OB5VMB-B4U2U-DK2WRW": { refid: null, userref: 1001, status: "open", opentm: 1688665899.5699, descr: { pair: "XBTUSD", type: "sell", ordertype: "stop-loss", price: "27500.0" }, vol: "0.5", vol_exec: "0" },
        },
      },
    });
    const { openOrdersDetailed } = await import("@/lib/kraken.server");
    const rows = await openOrdersDetailed(key);
    expect(seen[0]!.url).toBe("https://api.kraken.com/0/private/OpenOrders");
    expect(seen[0]!.headers["API-Key"]).toBe("test-key");
    expect(seen[0]!.headers["API-Sign"]).toMatch(/^[A-Za-z0-9+/=]+$/);
    expect(rows.map((r) => [r.txid, r.side, r.ordertype])).toEqual([
      ["OQCLML-BW3P3-BUCMWZ", "buy", "limit"],
      ["OB5VMB-B4U2U-DK2WRW", "sell", "stop-loss"],
    ]);
  });

  it("CancelOrder: count 1 is accepted and the txid is sent in the body", async () => {
    reply({ error: [], result: { count: 1 } });
    const { cancelOrderAccepted } = await import("@/lib/kraken.server");
    expect(await cancelOrderAccepted("OQCLML-BW3P3-BUCMWZ", key)).toBe(true);
    expect(seen[0]!.url).toBe("https://api.kraken.com/0/private/CancelOrder");
    expect(new URLSearchParams(seen[0]!.body).get("txid")).toBe("OQCLML-BW3P3-BUCMWZ");
  });

  it("CancelOrder: count 0 is not a cancel; an error reply surfaces Kraken's own text", async () => {
    reply({ error: [], result: { count: 0 } });
    const { cancelOrderAccepted } = await import("@/lib/kraken.server");
    expect(await cancelOrderAccepted("OX", key)).toBe(false);
    reply({ error: ["EOrder:Unknown order"] });
    await expect(cancelOrderAccepted("OX", key)).rejects.toThrow("EOrder:Unknown order");
  });
});
