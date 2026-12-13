import { EntryCheckRefused } from "@/lib/order-decision.server";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { chooseSpotVenue, robinhoodGate, sizeRobinhoodOrder, robinhoodSymbolForAsset } from "@/domain/robinhood";
import { applyFill, type LotBook } from "@/domain/fills";
import { executeRobinhoodProposal, type RhExecDeps } from "@/lib/robinhood-execute.server";

describe("venue selection for both", () => {
  it("picks Robinhood when cheaper after Kraken's fee", () => {
    const p = chooseSpotVenue({ kraken: { ask: 100, feeRate: 0.0026 }, robinhood: { ask: 100.2, feeRate: 0 } });
    expect(p.venue).toBe("robinhood");
    expect(p.reason).toMatch(/cheaper after fees/);
  });
  it("picks Kraken when cheaper after fees", () => {
    expect(chooseSpotVenue({ kraken: { ask: 100, feeRate: 0.0026 }, robinhood: { ask: 101, feeRate: 0 } }).venue).toBe("kraken");
  });
  it("falls back to Kraken with the reason when Robinhood has no quote", () => {
    const p = chooseSpotVenue({ kraken: { ask: 100, feeRate: 0.0026 }, robinhood: null, robinhoodMissing: "Robinhood is not connected" });
    expect(p.venue).toBe("kraken");
    expect(p.reason).toContain("Robinhood is not connected");
  });
  it("buys nothing with no quote anywhere", () => {
    expect(chooseSpotVenue({ kraken: null, robinhood: null }).venue).toBeNull();
  });
});

describe("live without a key", () => {
  it("is a logged stand-aside", () => {
    expect(robinhoodGate({ execution: "live", connected: false })).toEqual({ ok: false, standAside: "Robinhood not connected" });
  });
  it("paper without a key prices at the Kraken public quote", () => {
    expect(robinhoodGate({ execution: "paper", connected: false })).toEqual({ ok: true, priceSource: "kraken_public" });
  });
});

describe("sizing", () => {
  it("rounds quantity down and limit up to Robinhood's increments", () => {
    const s = sizeRobinhoodOrder({
      stakeUsd: 50,
      ask: 60000.004,
      pair: { symbol: "BTC-USD", status: "tradable", minOrderSize: 0.000001, maxOrderSize: 20, assetIncrement: 0.000001, quoteIncrement: 0.01 },
    });
    expect(s.ok && s.limitPrice).toBe(60000.01);
    expect(s.ok && s.quantity).toBe(0.000833);
  });
  it("maps Kraken-style assets", () => {
    expect(robinhoodSymbolForAsset("XBT")).toBe("BTC-USD");
    expect(robinhoodSymbolForAsset("eth")).toBe("ETH-USD");
  });
});

describe("paper never hits the order API", () => {
  it("paper.server imports no Robinhood order or credential module", () => {
    const src = readFileSync(new URL("../paper.server.ts", import.meta.url), "utf8");
    const imports = src.split("\n").filter((l) => l.startsWith("import"));
    for (const m of ["robinhood-api", "robinhood-credentials", "robinhood-execute", "robinhood-sign"]) {
      expect(imports.some((l) => l.includes(m))).toBe(false);
    }
  });

  it("a Robinhood paper fill writes a paper fill and calls no order function", async () => {
    const placeLimitBuy = vi.fn();
    vi.doMock("@/lib/robinhood-api.server", () => ({ placeLimitBuy }));
    const recorded: unknown[] = [];
    vi.doMock("@/lib/fills.server", () => ({ recordFills: async (_u: string, _t: number, f: unknown[]) => { recorded.push(...f); return f.length; } }));
    vi.doMock("@/lib/holder-policy.server", () => ({ holderEntryProblem: async () => null }));
    const { simulatePaperFill } = await import("@/lib/paper.server");
    const inserts: Record<string, unknown>[] = [];
    const supabase = {
      from: () => ({
        insert: (row: Record<string, unknown>) => {
          inserts.push(row);
          return { select: () => ({ single: async () => ({ data: { id: "p1" }, error: null }) }) };
        },
      }),
    };
    await simulatePaperFill({
      supabase: supabase as never, userId: "u", tempId: 7, strategyId: "s", ruleIndex: 0,
      venue: "robinhood", pair: "BTC-USD", symbol: "BTC-USD", askPrice: 60000, volume: 0.001,
      slippagePoints: 0, modelCents: 0, edgePoints: 1, rationale: "", now: 0, ledgerInserts: [],
    });
    expect(placeLimitBuy).not.toHaveBeenCalled();
    expect(inserts[0]).toMatchObject({ venue: "robinhood", mode: "paper", state: "filled" });
    expect(recorded[0]).toMatchObject({ mode: "paper", venue: "robinhood", side: "buy" });
    vi.doUnmock("@/lib/robinhood-api.server");
    vi.doUnmock("@/lib/fills.server");
    vi.doUnmock("@/lib/holder-policy.server");
  });
});

describe("proposal -> confirm -> adapter", () => {
  const proposal = { id: "prop-1", user_id: "u", temp_id: 7, symbol: "BTC-USD", pair: "BTC-USD", size: 0.001, limit_cents: 6000001 };
  const deps = (over: Partial<RhExecDeps> = {}): RhExecDeps & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      loadAccount: async () => ({ key: { apiKey: "k", privateKeyB64: "x" }, allowlist: null }),
      beforeSend: async () => undefined,
      placeLimitBuy: vi.fn(async (_k: unknown, _r: unknown, gate: () => Promise<void>) => { await gate(); return { id: "rh-1", symbol: "BTC-USD", side: "buy" as const, state: "open", filledQuantity: 0, averagePrice: null, feeChargedUsd: null, executions: [] }; }),
      captureFills: vi.fn(async () => undefined),
      markPlaced: async () => { calls.push("placed"); },
      markUnknown: async () => { calls.push("unknown"); },
      record: async (t) => { calls.push(`ev:${t}`); },
      ...over,
    };
  };
  it("places a limit buy with the proposal id as client order id and captures fills", async () => {
    const d = deps();
    const out = await executeRobinhoodProposal(proposal, d);
    expect(out.kind).toBe("placed");
    expect(d.placeLimitBuy).toHaveBeenCalledWith({ apiKey: "k", privateKeyB64: "x" }, { clientOrderId: "prop-1", symbol: "BTC-USD", quantity: 0.001, limitPrice: 60000.01 }, expect.any(Function));
    expect(d.captureFills).toHaveBeenCalledWith({ userId: "u", tempId: 7, orderId: "rh-1" });
    expect(d.calls).toEqual(["ev:placing", "placed", "ev:placed"]);
  });
  it("sends nothing without a key", async () => {
    const d = deps({ loadAccount: async () => null });
    const out = await executeRobinhoodProposal(proposal, d);
    expect(out.kind).toBe("stopped");
    expect(d.placeLimitBuy).not.toHaveBeenCalled();
  });
  it("refuses a symbol off the allowlist", async () => {
    const d = deps({ loadAccount: async () => ({ key: { apiKey: "k", privateKeyB64: "x" }, allowlist: ["ETH-USD"] }) });
    expect((await executeRobinhoodProposal(proposal, d)).kind).toBe("stopped");
    expect(d.placeLimitBuy).not.toHaveBeenCalled();
  });
  it("final risk refusal sends no order and is not an ambiguous venue outcome", async () => {
    const send = vi.fn();
    const d = deps({ beforeSend: async () => { throw new EntryCheckRefused("Risk changed"); },
      placeLimitBuy: vi.fn(async (_key, _req, check) => { await check(); send(); throw new Error("must not reach send"); }) });
    expect((await executeRobinhoodProposal(proposal, d)).kind).toBe("stopped");
    expect(send).not.toHaveBeenCalled();
    expect(d.calls).not.toContain("unknown");
  });
  it("marks unknown when Robinhood errors", async () => {
    const d = deps({ placeLimitBuy: vi.fn(async () => { throw new Error("boom"); }) });
    expect((await executeRobinhoodProposal(proposal, d)).kind).toBe("unknown");
    expect(d.calls).toContain("unknown");
  });
});

describe("a Robinhood sell computes realised P&L", () => {
  it("FIFO after fees", () => {
    const book: LotBook = new Map();
    const base = { venue: "robinhood", symbol: "BTC-USD" };
    applyFill(book, { ...base, side: "buy", size: 0.01, notionalUsd: 600, feeUsd: 0 });
    const r = applyFill(book, { ...base, side: "sell", size: 0.01, notionalUsd: 650, feeUsd: 0 });
    expect(r).toBeCloseTo(50);
  });
});
