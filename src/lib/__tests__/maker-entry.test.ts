import { describe, expect, it, vi } from "vitest";
import { expireMakerEntriesWith, type MakerExpiryDeps } from "@/lib/maker-entry.server";
import { orderFields } from "@/lib/kraken.server";

vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: {} }));

const spec = { krakenName: "XXBTZUSD", canonicalId: "XBTUSD", base: "XBT", quote: "USD", pairDecimals: 1, lotDecimals: 8, orderMin: 0.00005, tickSize: 0.1 };

describe("Kraken post-only flag (AddOrder oflags=post)", () => {
  it("is sent only when asked", () => {
    const req = { spec, volume: 0.0001, limitPrice: 60000, userref: 1, accountLabel: "t" };
    expect(orderFields(req, false)["oflags"]).toBeUndefined();
    expect(orderFields({ ...req, postOnly: true }, false)["oflags"]).toBe("post");
    expect(orderFields({ ...req, postOnly: true }, true)).toMatchObject({ oflags: "post", validate: "true", ordertype: "limit", type: "buy" });
    expect(orderFields({ ...req, side: "sell" }, false)["type"]).toBe("sell");
  });
});

function deps(over: Partial<MakerExpiryDeps> & { states: { volumeExecuted: number }[] }): MakerExpiryDeps & { calls: string[] } {
  const calls: string[] = [];
  let i = 0;
  return {
    calls,
    cancel: async (txid) => { calls.push(`cancel:${txid}`); },
    query: async () => ({ status: "open", volume: 1, volumeExecuted: over.states[Math.min(i++, over.states.length - 1)]!.volumeExecuted }),
    markMissed: async (id) => { calls.push(`missed:${id}`); },
    record: async (_r, t, d) => { calls.push(`ev:${t}:${d.slice(0, 13)}`); },
    now: () => 10_000,
    ...over,
  };
}
const row = { id: "p1", venue_order_id: "OTX", size: 1, cancel_after_at: new Date(5_000).toISOString(), cancel_after_ms: 3 * 3_600_000, temp_id: 1, question: "q" };

describe("cancel-after-N on Kraken", () => {
  it("unfilled: cancels and marks missed", async () => {
    const d = deps({ states: [{ volumeExecuted: 0 }, { volumeExecuted: 0 }] });
    const out = await expireMakerEntriesWith([row], d);
    expect(out.missedIds).toEqual(["p1"]);
    expect(d.calls).toEqual(["cancel:OTX", "missed:p1", "ev:cancelled:missed: the l"]);
  });
  it("partial: cancels the rest and keeps the fill for reconciliation", async () => {
    const d = deps({ states: [{ volumeExecuted: 0.3 }, { volumeExecuted: 0.3 }] });
    const out = await expireMakerEntriesWith([row], d);
    expect(out.missedIds).toEqual([]);
    expect(d.calls).toEqual(["cancel:OTX", "ev:cancelled:partly filled"]);
  });
  it("a fill landing during the cancel is not called missed", async () => {
    const d = deps({ states: [{ volumeExecuted: 0 }, { volumeExecuted: 0.5 }] });
    const out = await expireMakerEntriesWith([row], d);
    expect(out.missedIds).toEqual([]);
  });
  it("not yet due: nothing happens", async () => {
    const d = deps({ states: [{ volumeExecuted: 0 }], now: () => 1_000 });
    await expireMakerEntriesWith([row], d);
    expect(d.calls).toEqual([]);
  });
  it("a failed cancel is retried next pass, not marked missed", async () => {
    const d = deps({ states: [{ volumeExecuted: 0 }], cancel: async () => { throw new Error("EService:Unavailable"); } });
    const out = await expireMakerEntriesWith([row], d);
    expect(out.missedIds).toEqual([]);
    expect(out.notes[0]).toContain("could not be cancelled");
  });
});
