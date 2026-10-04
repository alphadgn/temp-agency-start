import { describe, expect, it } from "vitest";
import { aggregatePublicLine, inCollection, type ScopedFill } from "@/domain/collection-performance";
import type { FillPayload } from "@/domain/fills";
import { COLLECTION_PING } from "@/lib/fills.server";

const END = Date.UTC(2026, 9, 4, 12, 0, 0);
const win = { startMs: END - 3600_000, endMs: END, bucketMs: 0 };
const marks = new Map();
let n = 0;
function f(tempId: number, holder: string, atMs: number, side: "buy" | "sell" = "sell"): ScopedFill {
  const fill: FillPayload = {
    mode: "live", venue: "kraken", symbol: "XBT/USD", side, size: 1, price: 10, notionalUsd: 10, feeUsd: 0,
    orderId: `o${n}`, tradeId: `t${n++}`, filledAt: new Date(atMs).toISOString(), realisedUsd: 1,
  };
  return { tempId, holder, fill };
}

describe("public collection line", () => {
  it("1 TEMP: suppressed", () => {
    const l = aggregatePublicLine("kraken_live", [f(1, "a", END - 600_000)], win, marks, 0);
    expect(l).toMatchObject({ published: false, reason: "not_enough_holders" });
  });
  it("3 TEMPs, 1 holder: suppressed", () => {
    const rows = [1, 2, 3].map((t) => f(t, "a", END - 600_000));
    expect(aggregatePublicLine("kraken_live", rows, win, marks, 0).published).toBe(false);
  });
  it("3 TEMPs, 2 holders: shown", () => {
    const rows = [f(1, "a", END - 600_000), f(2, "a", END - 600_000), f(3, "b", END - 600_000)];
    const l = aggregatePublicLine("kraken_live", rows, win, marks, 0);
    expect(l.published).toBe(true);
    if (l.published) expect(l.buckets.at(-1)!.totalUsd).toBeCloseTo(3);
  });
  it("small bucket is merged into its neighbour", () => {
    const rows = [f(1, "a", END - 50 * 60_000), f(2, "a", END - 30 * 60_000), f(3, "b", END - 30 * 60_000)];
    const l = aggregatePublicLine("kraken_live", rows, win, marks, 0);
    if (!l.published) throw new Error("expected published");
    for (const b of l.buckets) expect(b.fills === 0 || b.fills >= 3).toBe(true);
    expect(l.buckets.reduce((s, b) => s + b.fills, 0)).toBe(3);
    expect(l.buckets.some((b) => b.totalUsd > 0 && b.totalUsd < 3)).toBe(false);
  });
  it("3 historical TEMPs, 1 active in window: no movement", () => {
    const old = END - 2 * 3600_000;
    const rows = [f(1, "a", old), f(2, "a", old), f(3, "b", old), f(1, "a", END - 600_000)];
    const l = aggregatePublicLine("kraken_live", rows, win, marks, 0);
    if (!l.published) throw new Error("expected published carry-in");
    expect(l.movement).toBe(false);
    expect(l.buckets).toEqual([]);
    expect(l.carryInUsd).toBeCloseTo(3);
  });
  it("1 active TEMP and carry-in not publishable: suppressed", () => {
    const old = END - 2 * 3600_000;
    const rows = [f(1, "a", old), f(2, "b", END - 600_000), f(3, "b", END - 600_000), f(2, "b", END - 300_000)];
    const l = aggregatePublicLine("kraken_live", rows, { ...win, startMs: END - 900_000 }, marks, 0);
    expect(l).toMatchObject({ published: false, reason: "not_enough_holders" });
  });
  it("3 active TEMPs from 2 holders in window: movement shown", () => {
    const old = END - 2 * 3600_000;
    const rows = [f(1, "a", old), f(2, "a", old), f(3, "b", old), f(1, "a", END - 600_000), f(2, "a", END - 600_000), f(3, "b", END - 600_000)];
    const l = aggregatePublicLine("kraken_live", rows, win, marks, 0);
    if (!l.published) throw new Error("expected published");
    expect(l.movement).toBe(true);
    expect(l.buckets.at(-1)!.totalUsd).toBeCloseTo(6);
  });
  it("public JSON has no ids, addresses or fill sizes", () => {
    const rows = [f(11, "0xabc", END - 600_000), f(12, "0xabc", END - 600_000), f(13, "user-b", END - 600_000)];
    const json = JSON.stringify(aggregatePublicLine("kraken_live", rows, win, marks, 0));
    const keys = new Set<string>();
    JSON.parse(json, (k, v) => (keys.add(k), v));
    for (const bad of ["tempId", "holder", "userId", "orderId", "tradeId", "symbol", "size", "price", "side", "address"]) expect(keys.has(bad)).toBe(false);
    expect(json).not.toMatch(/0xabc|user-b|XBT/);
  });
  it("broadcast ping is payload-free", () => {
    expect(COLLECTION_PING.payload).toEqual({});
  });
});

describe("collection scope", () => {
  const fill = f(5, "u", END).fill;
  const linked = new Set(["u"]);
  const hired = new Set(["u:5", "u:3000"]);
  it("excludes out-of-collection temp ids", () => {
    expect(inCollection({ userId: "u", tempId: 3000, fill }, linked, hired)).toBe(false);
    expect(inCollection({ userId: "u", tempId: 0, fill }, linked, hired)).toBe(false);
    expect(inCollection({ userId: "u", tempId: null, fill }, linked, hired)).toBe(false);
  });
  it("excludes unlinked holders, unhired TEMPs and test rows", () => {
    expect(inCollection({ userId: "u", tempId: 5, fill }, linked, hired)).toBe(true);
    expect(inCollection({ userId: "x", tempId: 5, fill }, linked, new Set(["x:5"]))).toBe(false);
    expect(inCollection({ userId: "u", tempId: 6, fill }, linked, hired)).toBe(false);
    expect(inCollection({ userId: "u", tempId: 5, fill: { ...fill, tradeId: "test-1" } }, linked, hired)).toBe(false);
  });
});
