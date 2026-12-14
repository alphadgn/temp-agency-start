import { beforeEach, describe, expect, it, vi } from "vitest";
const mock = vi.hoisted(() => ({ result: { data: [] as Record<string, unknown>[] | null, error: null as { message: string } | null, count: null as number | null } }));
vi.mock("@/integrations/supabase/client.server", () => {
  const chain = { select: () => chain, eq: () => chain, limit: async () => mock.result };
  return { supabaseAdmin: { from: () => chain } };
});
import { loadBlockedFindingKeys } from "../scan-research.server";
beforeEach(() => { mock.result = { data: [], error: null, count: 0 }; });
describe("complete stricken-finding reads", () => {
  it("reads keys when the exact count matches", async () => {
    mock.result = { data: [{ finding_key: "top20:BTC" }], error: null, count: 1 };
    expect(await loadBlockedFindingKeys()).toEqual(new Set(["top20:BTC"]));
  });
  it("a truncated read refuses rather than allowing an omitted finding", async () => {
    mock.result = { data: [{ finding_key: "top20:BTC" }], error: null, count: 2 };
    await expect(loadBlockedFindingKeys()).rejects.toThrow("completely");
  });
  it("an uncounted read refuses", async () => {
    mock.result.count = null;
    await expect(loadBlockedFindingKeys()).rejects.toThrow("completely");
  });
  it("an unreadable list refuses", async () => {
    mock.result.error = { message: "unavailable" };
    await expect(loadBlockedFindingKeys()).rejects.toThrow("unavailable");
  });
});
