import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { readVenueFunds } from "../funds.server";
vi.mock("@/lib/kraken-credentials.server", () => ({ loadKraken: async () => ({ key: {} }) }));
vi.mock("@/lib/kraken-book.server", () => ({ readKrakenBook: async () => ({ ok: true, freeCashUsd: 1000, totalUsd: 1000 }) }));
function store(error: { message: string } | null = null, count = 1) {
  const filters: Record<string, unknown> = {};
  const rows = [{ id: "live", mode: "live", state: "unknown", size: 2, filled_size: 0, limit_cents: 10000 },
    { id: "paper", mode: "paper", state: "pending", size: 10, filled_size: 0, limit_cents: 10000 }];
  const q = { select: () => q, eq: (key: string, value: unknown) => { filters[key] = value; return q; },
    then: (resolve: (result: unknown) => unknown) => Promise.resolve({ error, count, data: rows.filter((r) => r.mode === filters["mode"]) }).then(resolve) };
  return { from: () => q } as unknown as SupabaseClient<Database>;
}
describe("live fund reservations", () => {
  it("reserves unknown sends without letting paper proposals consume live cash", async () => {
    const funds = await readVenueFunds(store(), "owner", "kraken");
    expect(funds.committedUsd).toBe(200);
    expect(funds.availableUsd).toBe(800);
  });
  it("excludes the current proposal reservation", async () => {
    expect((await readVenueFunds(store(), "owner", "kraken", "live")).availableUsd).toBe(1000);
  });
  it("fails closed rather than trusting truncated reservations", async () => {
    await expect(readVenueFunds(store(null, 1001), "owner", "kraken")).rejects.toThrow("completely");
  });
  it("fails closed when committed funds cannot be read", async () => {
    await expect(readVenueFunds(store({ message: "timeout" }), "owner", "kraken")).rejects.toThrow("could not be read");
  });
});
