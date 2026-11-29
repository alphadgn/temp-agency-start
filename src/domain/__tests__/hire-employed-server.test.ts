import { beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  from: vi.fn(),
  insert: vi.fn(),
  ownersOf: vi.fn(),
  fetchAllPages: vi.fn(),
}));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/holder-policy.server", () => ({ requireHolder: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from } }));
vi.mock("@/lib/chain.server", () => ({ ownersOf: mocks.ownersOf }));
vi.mock("@/lib/paged", () => ({ fetchAllPages: mocks.fetchAllPages }));
import { hireTemps } from "@/lib/assignments.functions";

const active = { id: "posting-25", temp_id: 25, job: "research_ii", venue: "kraken", mode: "live", active: true };
let assignmentError: { message: string } | null = null;

beforeEach(() => {
  vi.clearAllMocks();
  assignmentError = null;
  mocks.ownersOf.mockResolvedValue(new Map([[25, "0xholder"]]));
  mocks.fetchAllPages.mockResolvedValue([]);
  mocks.from.mockImplementation((table: string) => {
    const result = table === "wallet_links"
      ? { data: [{ address: "0xholder" }], error: null }
      : table === "assignments"
        ? { data: [active], error: assignmentError }
        : { data: { venue: "kraken" }, error: null };
    const query = {
      select: () => query,
      eq: () => query,
      in: () => Promise.resolve(result),
      maybeSingle: () => Promise.resolve(result),
      insert: mocks.insert,
      then: (resolve: (value: typeof result) => unknown) => Promise.resolve(result).then(resolve),
    };
    return query;
  });
});

const invoke = hireTemps as unknown as (input: {
  data: { tempIds: number[]; mode: "live"; desk?: "training"; venue?: "robinhood" };
  context: { userId: string; supabase: { from: typeof mocks.from } };
}) => Promise<{ hired: number; posted: number; skipped: string[] }>;

it("rejects employed #0025 with no new posting or employment event", async () => {
  const result = await invoke({ data: { tempIds: [25], mode: "live" }, context: { userId: "holder", supabase: { from: mocks.from } } });
  expect(result.hired).toBe(0);
  expect(result.posted).toBe(0);
  expect(result.skipped).toHaveLength(1);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(active.active).toBe(true);
});

it("cannot re-hire employed #0025 onto another desk or venue", async () => {
  const result = await invoke({ data: { tempIds: [25], mode: "live", desk: "training", venue: "robinhood" }, context: { userId: "holder", supabase: { from: mocks.from } } });
  expect(result.posted).toBe(0);
  expect(mocks.insert).not.toHaveBeenCalled();
  expect(active.job).toBe("research_ii");
  expect(active.venue).toBe("kraken");
});

it("refuses hiring if current employment cannot be read", async () => {
  assignmentError = { message: "unavailable" };
  await expect(invoke({ data: { tempIds: [25], mode: "live" }, context: { userId: "holder", supabase: { from: mocks.from } } })).rejects.toThrow("Employment could not be checked");
  expect(mocks.insert).not.toHaveBeenCalled();
});