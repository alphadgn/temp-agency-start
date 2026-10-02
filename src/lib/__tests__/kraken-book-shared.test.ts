import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Kraken book is read once and shared across server instances: one holds
 * the lease and asks Kraken, the others are served its answer. Each instance
 * is simulated by re-importing the module with fresh memory.
 */

const calls = { private: [] as string[], ticker: 0 };
const table = new Map<
  string,
  { book: unknown; read_at: string | null; lease_until: number | null }
>();

vi.mock("@/integrations/supabase/client.server", () => {
  const from = () => {
    let scope = "";
    const q = {
      select: () => q,
      eq: (_c: string, v: string) => {
        scope = v;
        return q;
      },
      maybeSingle: async () => ({ data: table.get(scope) ?? null }),
      upsert: async (row: { scope: string; book: unknown; read_at: string }) => {
        table.set(row.scope, { book: row.book, read_at: row.read_at, lease_until: null });
        return { error: null };
      },
      update: () => ({
        eq: async (_c: string, v: string) => {
          const r = table.get(v);
          if (r) r.lease_until = null;
          return { error: null };
        },
      }),
    };
    return q;
  };
  const rpc = async (_fn: string, args: { _scope: string; _lease_seconds: number }) => {
    const r = table.get(args._scope) ?? { book: null, read_at: null, lease_until: null };
    table.set(args._scope, r);
    if (r.lease_until !== null && r.lease_until > Date.now()) return { data: false, error: null };
    r.lease_until = Date.now() + args._lease_seconds * 1000;
    return { data: true, error: null };
  };
  return { supabaseAdmin: { from, rpc } };
});

vi.mock("@/lib/kraken.server", () => ({
  privatePost: async (endpoint: string) => {
    calls.private.push(endpoint);
    await new Promise((r) => setTimeout(r, 50));
    if (endpoint === "BalanceEx") {
      return {
        USDC: { balance: "120.50", hold_trade: "20.50" },
        XXBT: { balance: "0.01", hold_trade: "0" },
        XETH: { balance: "0.5", hold_trade: "0" },
      };
    }
    if (endpoint === "OpenOrders") return { open: { A: {}, B: {} } };
    throw new Error("unexpected");
  },
  publicGet: async (endpoint: string, q: Record<string, string>) => {
    calls.ticker += 1;
    expect(endpoint).toBe("Ticker");
    expect(q["pair"]).toContain(",");
    return { XXBTZUSD: { b: ["60000"] }, XETHZUSD: { b: ["3000"] } };
  },
  assetPairs: async () =>
    new Map([
      ["XBT/USD", { krakenName: "XXBTZUSD" }],
      ["ETH/USD", { krakenName: "XETHZUSD" }],
    ]),
}));

const key = { apiKey: "k", apiSecret: "s" };

async function freshInstance() {
  vi.resetModules();
  return import("@/lib/kraken-book.server");
}

describe("shared Kraken book", () => {
  beforeEach(() => {
    calls.private = [];
    calls.ticker = 0;
    table.clear();
  });

  it("prices every coin in one call and reads open orders in the same pass", async () => {
    const { readKrakenBook } = await freshInstance();
    const book = await readKrakenBook(key);
    expect(book.ok).toBe(true);
    expect(book.freeCashUsd).toBeCloseTo(100);
    expect(book.totalUsd).toBeCloseTo(120.5 + 600 + 1500);
    expect(book.openOrders).toBe(2);
    expect(calls.ticker).toBe(1);
  });

  it("serves a second instance from the shared read, without asking Kraken", async () => {
    await (await freshInstance()).readKrakenBook(key);
    const asked = calls.private.length;
    const book = await (await freshInstance()).readKrakenBook(key);
    expect(book.ok).toBe(true);
    expect(calls.private.length).toBe(asked);
  });

  it("makes instances reading at the same moment wait for one Kraken read", async () => {
    const a = await freshInstance();
    const b = await freshInstance();
    const [x, y] = await Promise.all([a.readKrakenBook(key), b.readKrakenBook(key)]);
    expect(x.ok && y.ok).toBe(true);
    expect(calls.private.filter((e) => e === "BalanceEx")).toHaveLength(1);
  });
});
