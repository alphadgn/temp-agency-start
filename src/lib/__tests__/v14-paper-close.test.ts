import { describe, expect, it, vi } from "vitest";
import { closeV14PaperTrade } from "../v14-paper-close.server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
function port(closedAt: string | null = null) {
  const filters: unknown[][] = [];
  const row = { id: "trade", pool: "paper", research: false, quantity: 2, closed_at: closedAt };
  const chain = { select: () => chain, eq: (...args: unknown[]) => { filters.push(args); return chain; }, single: async () => ({ data: row, error: null }) };
  const rpc = vi.fn(async () => ({ data: 0, error: null }));
  const from = vi.fn(() => chain);
  return { db: { from, rpc } as unknown as SupabaseClient<Database>, rpc, from, filters };
}
describe("V14-only paper close adapter", () => {
  it("scopes the trade to its owner and paper pool, then calls one atomic closer", async () => {
    const p = port();
    expect(await closeV14PaperTrade({ db: p.db, userId: "owner", tradeId: "trade", price: 110, fee: 1 })).toEqual({ closed: true, points: 0 });
    expect(p.filters).toContainEqual(["user_id", "owner"]);
    expect(p.filters).toContainEqual(["pool", "paper"]);
    expect(p.rpc).toHaveBeenCalledExactlyOnceWith("v14_close_trade", { p_trade: "trade", p_price: 110, p_fee: 1 });
    expect(p.from).toHaveBeenCalledExactlyOnceWith("account_trades");
  });
  it("closed trades do not close or credit again", async () => {
    const p = port("2026-12-13T14:20:00Z");
    expect((await closeV14PaperTrade({ db: p.db, userId: "owner", tradeId: "trade", price: 110, fee: 1 })).closed).toBe(false);
    expect(p.rpc).not.toHaveBeenCalled();
  });
  it("unknown fee refuses before the atomic closer", async () => {
    const p = port();
    await expect(closeV14PaperTrade({ db: p.db, userId: "owner", tradeId: "trade", price: 110, fee: null })).rejects.toThrow("known non-negative fee");
    expect(p.rpc).not.toHaveBeenCalled();
  });
  it("unknown price refuses before the atomic closer", async () => {
    const p = port();
    await expect(closeV14PaperTrade({ db: p.db, userId: "owner", tradeId: "trade", price: null, fee: 1 })).rejects.toThrow("real closing price");
    expect(p.rpc).not.toHaveBeenCalled();
  });
});
