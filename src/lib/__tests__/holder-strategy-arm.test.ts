import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const eligibility = vi.hoisted(() => vi.fn(async () => null as string | null));
const recorded = vi.hoisted(() => [] as unknown[]);
const run = vi.hoisted(() => vi.fn());
vi.mock("@/lib/holder-policy.server", () => ({ holderEntryProblem: eligibility }));
vi.mock("@/lib/fills.server", () => ({
  recordFills: async (_u: string, _t: number, rows: unknown[]) => {
    recorded.push(...rows);
    return rows.length;
  },
}));
vi.mock("@/lib/desk-run.server", () => ({ runDeskFor: run }));
vi.mock("@/lib/robinhood-api.server", () => ({ placeLimitBuy: vi.fn() }));

import { armSavedSetup } from "@/lib/holder-strategy.server";
import { runScheduledAgents } from "@/lib/agent-schedule.server";

const spot = {
  asset: "BTC",
  direction: "long",
  entry: { logic: "mean", rsi: "", candle: "1h", lookback: "20" },
  size: { stake: "10", dailyCap: "50", maxOpen: "3" },
  exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
};
const setup: { id: string; user_id: string; source: string; config: Record<string, unknown> } = {
  id: "setup-1",
  user_id: "holder",
  source: "user",
  config: {
    source: "user",
    objective: "user",
    strategyId: "",
    through: "kraken",
    limits: spot,
    wallet: null,
  },
};

function fakeDb(rows: (typeof setup)[] = [setup]) {
  const calls: { op: string; table?: string; payload?: unknown }[] = [];
  const state = { setups: rows.map((row) => ({ ...row, config: { ...row.config } })) };
  const db = {
    from(table: string) {
      const ctx: {
        op: string;
        payload: Record<string, unknown> | null;
        filters: Record<string, unknown>;
      } = { op: "select", payload: null, filters: {} };
      const api = {
        select: () => api,
        insert: (payload: Record<string, unknown>) => {
          ctx.op = "insert";
          ctx.payload = payload;
          calls.push({ op: "insert", table, payload });
          return api;
        },
        update: (payload: Record<string, unknown>) => {
          ctx.op = "update";
          ctx.payload = payload;
          calls.push({ op: "update", table, payload });
          return api;
        },
        delete: () => {
          ctx.op = "delete";
          calls.push({ op: "delete", table });
          return api;
        },
        eq: (key: string, value: unknown) => {
          ctx.filters[key] = value;
          return api;
        },
        maybeSingle: async () => ({ data: resolve(false), error: null }),
        single: async () => ({
          data: ctx.op === "insert" ? { id: "strategy-1" } : resolve(false),
          error: null,
        }),
        then: (resolvePromise: (value: { data: unknown; error: null }) => unknown) =>
          Promise.resolve(resolvePromise({ data: resolve(true), error: null })),
      };
      function resolve(list: boolean) {
        if (table === "holder_strategy_setups" && ctx.op === "select") {
          let found = state.setups.filter((row) => row.user_id === ctx.filters["user_id"]);
          if (ctx.filters["id"]) found = found.filter((row) => row.id === ctx.filters["id"]);
          return list ? found : (found[0] ?? null);
        }
        if (table === "holder_strategy_setups" && ctx.op === "update") {
          for (const row of state.setups)
            if (row.id === ctx.filters["id"])
              row.config = { ...(ctx.payload?.["config"] as Record<string, unknown> | undefined) };
          return null;
        }
        return list ? [] : null;
      }
      return api;
    },
    rpc: async (name: string, payload: unknown) => {
      calls.push({ op: name, payload });
      return { data: name === "go_paper", error: null };
    },
  };
  return { db: db as never, calls, state };
}

function scheduleDb() {
  const now = Date.now();
  return {
    rpc: async (name: string) => ({
      data: name === "claim_desk_run" || name === "finish_desk_run",
      error: null,
    }),
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      let projection = "";
      q["select"] = (s: string) => {
        projection = s;
        return q;
      };
      for (const method of ["eq", "order", "limit"]) q[method] = () => q;
      q["update"] = () => q;
      const result = () => ({
        error: null,
        data:
          table === "automation_settings"
            ? projection === "run_lease_until"
              ? { run_lease_until: new Date(now + 600_000).toISOString() }
              : { enabled: true, interval_minutes: 15, venue: "kraken" }
            : table === "strategies"
              ? [{ kind: "reentry" }]
              : [
                  {
                    id: "a",
                    temp_id: 25,
                    schedule_enabled: true,
                    schedule_interval_minutes: 15,
                    schedule_last_run_at: null,
                  },
                ],
      });
      q["maybeSingle"] = async () => result();
      q["then"] = (resolve: (v: unknown) => unknown) => resolve(result());
      return q;
    },
  };
}

beforeEach(() => {
  eligibility.mockReset().mockResolvedValue(null);
  recorded.length = 0;
  run.mockReset();
});

describe("account paper arm", () => {
  it("wires Kraken to go_paper and does not place a live order", async () => {
    const { db, calls, state } = fakeDb();
    const result = await armSavedSetup("holder", "setup-1", db, {
      keys: { kraken: true, robinhood: false, kalshi: false },
      keysKnown: { kraken: true, robinhood: true, kalshi: true },
      level: { held: 1, analystOrHigher: true, liveUnlocked: false },
      levelKnown: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.wired).toBe("paper_scheduler");
    const inserted = calls.find((c) => c.op === "insert" && c.table === "strategies");
    expect(inserted?.payload).toMatchObject({ armed: false, mode: "live", kind: "reentry" });
    expect(calls.find((c) => c.op === "go_paper")?.payload).toMatchObject({
      _user_id: "holder",
      _strategy_id: "strategy-1",
      _venue: "kraken",
    });
    expect(calls.some((c) => c.op === "go_live" || c.op === "submitLiveRoute")).toBe(false);
    expect(state.setups.find((row) => row.id === "setup-1")?.config).toMatchObject({ armed: true });
  });
  it("refuses an intern before any strategy is written", async () => {
    eligibility.mockResolvedValue(
      "An Analyst-or-higher agent held now is required. Interns never trade.",
    );
    const { db, calls } = fakeDb();
    const result = await armSavedSetup("holder", "setup-1", db);
    expect(result).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
  it("keeps User Wallet manual and live off", async () => {
    const wallet = {
      asset: "ETH",
      direction: "long",
      chain: "base",
      type: "margin",
      entry: { logic: "mean", rsi: "", candle: "1h", lookback: "20" },
      size: { stake: "10", dailyCap: "50", maxOpen: "3", leverage: "1" },
      exits: { tp: "7", sl: "3.5", trail: "3.5", hold: "48" },
    };
    const { db, calls } = fakeDb([
      {
        ...setup,
        config: {
          source: "user",
          objective: "user",
          strategyId: "",
          through: "wallet",
          limits: null,
          wallet,
        },
      },
    ]);
    const result = await armSavedSetup("holder", "setup-1", db, {
      keys: { kraken: false, robinhood: false, kalshi: false },
      keysKnown: { kraken: true, robinhood: true, kalshi: true },
      level: { held: 1, analystOrHigher: true, liveUnlocked: false },
      levelKnown: true,
    });
    expect(result.ok && result.wired).toBe("wallet_manual");
    expect(calls.some((c) => c.op === "go_paper" || c.op === "go_live")).toBe(false);
    expect(calls.find((c) => c.table === "profiles")?.payload).toEqual({ live_enabled: false });
    expect(calls.find((c) => c.table === "strategies" && c.op === "update")?.payload).toEqual({
      armed: false,
    });
  });
  it("switches off a saved type the venue cannot use and does not arm it", async () => {
    const { db, calls, state } = fakeDb([
      {
        ...setup,
        config: { ...setup.config, tradingType: "prediction", armed: true, active: true },
      },
    ]);
    const result = await armSavedSetup("holder", "setup-1", db, {
      keys: { kraken: true, robinhood: true, kalshi: true },
      keysKnown: { kraken: true, robinhood: true, kalshi: true },
      level: { held: 1, analystOrHigher: true, liveUnlocked: true },
      levelKnown: true,
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("armed");
    expect(result.detail).toMatch(/Pick an available trading type/);
    expect(calls.some((c) => c.op === "go_paper" || c.op === "insert")).toBe(false);
    expect(state.setups[0]?.config).toMatchObject({
      armed: false,
      active: false,
      tradingType: "prediction",
    });
  });
  it("runs a scheduled paper fill through the paper engine with a supplied quote", async () => {
    const { simulatePaperFill } = await import("@/lib/paper.server");
    const inserts: Record<string, unknown>[] = [];
    run.mockImplementation(async () => {
      await simulatePaperFill({
        supabase: {
          from: () => ({
            insert: (row: Record<string, unknown>) => {
              inserts.push(row);
              return {
                select: () => ({ single: async () => ({ data: { id: "paper-1" }, error: null }) }),
              };
            },
          }),
        } as never,
        userId: "holder",
        tempId: 25,
        strategyId: "strategy-1",
        ruleIndex: 0,
        venue: "kraken",
        pair: "BTC/USDC",
        symbol: "BTC",
        askPrice: 60000,
        volume: 0.001,
        slippagePoints: 0,
        modelCents: 0,
        edgePoints: 1,
        rationale: "scheduled paper",
        now: Date.now(),
        ledgerInserts: [],
      });
      return { proposed: 1, notes: ["PAPER fill"], bookSizeSource: "paper" };
    });
    const schedule = scheduleDb();
    const ran = await runScheduledAgents({
      supabase: schedule as never,
      userId: "holder",
      mode: "live",
      now: Date.now(),
      origin: "http://localhost",
      venue: "kraken",
    });
    expect(ran.ran).toBe(true);
    expect(ran.proposed).toBe(1);
    expect(inserts[0]).toMatchObject({ mode: "paper", venue: "kraken", state: "filled" });
    expect(recorded[0]).toMatchObject({ mode: "paper", venue: "kraken", side: "buy" });
    const paper = readFileSync(new URL("../paper.server.ts", import.meta.url), "utf8");
    expect(paper).not.toMatch(/robinhood-api|kraken-trade|placeLimitBuy|placeSpotOrder/);
    const krakenDesk = readFileSync(new URL("../kraken-desk.server.ts", import.meta.url), "utf8");
    expect(krakenDesk).toContain('await import("@/lib/paper.server")');
    expect(krakenDesk).toContain("simulatePaperFill");
    const sql = readFileSync(
      new URL("../../../drizzle/migrations/0000_go_live_single_transaction.sql", import.meta.url),
      "utf8",
    );
    const body = sql.slice(
      sql.indexOf("FUNCTION public.go_paper"),
      sql.indexOf("REVOKE ALL ON FUNCTION public.go_paper"),
    );
    expect(body).toContain("live_enabled = false");
    expect(body).toContain("enabled");
    expect(body).not.toContain("live_enabled = true");
  });
});
