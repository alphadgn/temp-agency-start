import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Mid-run Stop, desk by desk. Live orders from every desk (Kraken, including
 * User data / "My Kraken strategy", Robinhood, Pullback, Hedge Point and the
 * prediction desk) reach a venue only through autoDecide -> confirmCore, which
 * re-reads the switch; paper fills and new proposals are gated in each desk's
 * loop. A Stop that lands between two orders stops the second one.
 */

type Row = Record<string, unknown>;
const db: Record<string, Row[]> = {};
const passedGate: string[] = [];

vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/admin.server", () => ({ killSwitchActive: async () => false }));
// Exercise the historical post-activation switch path using no venue calls.
vi.mock("@/domain/live-route", async (orig) => ({ ...(await orig<object>()), LIVE_ROUTE_ACTIVE: true }));
vi.mock("@/lib/holder-policy.server", () => ({ holderEntryProblem: async () => null }));
vi.mock("@/lib/agency-plan.server", () => ({ loadRosterPlan: async () => ({}) }));
vi.mock("@/domain/plan", async (orig) => ({
  ...(await orig<object>()),
  // Anything that gets past the kill switch is counted here, then stopped safely (no venue call).
  effectiveRole: (_plan: unknown, tempId: number) => {
    passedGate.push(String(tempId));
    return { trades: false, reason: "test harness: stops after the kill-switch gate" };
  },
}));
vi.mock("@/integrations/supabase/client.server", () => {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let op: "select" | "update" = "select";
    let patch: Row = {};
    const run = (single: boolean) => {
      const rows = (db[table] ?? []).filter((r) => filters.every(([c, v]) => r[c] === v));
      if (op === "update") rows.forEach((r) => Object.assign(r, patch));
      return { data: single ? rows[0] ?? null : rows, error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Row) => { op = "update"; patch = p; return q; },
      insert: () => q,
      eq: (c: string, v: unknown) => { filters.push([c, v]); return q; },
      neq: () => q, in: () => q, is: () => q, order: () => q, limit: () => q,
      maybeSingle: () => Promise.resolve(run(true)),
      single: () => Promise.resolve(run(true)),
      then: (res: (v: unknown) => unknown) => Promise.resolve(run(false)).then(res),
    };
    return q;
  };
  return { supabaseAdmin: { from, rpc: async () => ({ data: true, error: null }) } };
});

beforeEach(() => {
  passedGate.length = 0;
  db["profiles"] = [{ id: "u1", trading_state: "running", trading_state_changed_at: null, automatic: true, automatic_notices: false }];
  db["proposals"] = [1, 2, 3].map((n) => ({ id: `p${n}`, user_id: "u1", temp_id: n, state: "pending", mode: "live", venue: "kraken", question: `order ${n}`, size: 1, limit_cents: 100, outcome: "spot" }));
});

describe("kill switch mid-run: the final gate before any live venue order", () => {
  it("a Stop that lands during a desk run stops every later order (autoDecide re-reads the switch)", async () => {
    const { autoDecide } = await import("@/lib/approval.functions");
    const headlines: string[] = [];
    for (const id of ["p1", "p2", "p3"]) {
      const r = await autoDecide(id, "u1");
      headlines.push(r.headline);
      // Stop lands after the first order of the run.
      if (id === "p1") db["profiles"]![0]!["trading_state"] = "stopped";
    }
    expect(passedGate).toEqual(["1"]);
    expect(headlines.slice(1)).toEqual(["Trading is paused or stopped", "Trading is paused or stopped"]);
    // The first import of the decision module can take several seconds on a loaded runner.
  }, 30_000);

  it("Pause blocks the same way", async () => {
    db["profiles"]![0]!["trading_state"] = "paused";
    const { autoDecide } = await import("@/lib/approval.functions");
    const r = await autoDecide("p1", "u1");
    expect(r.headline).toBe("Trading is paused or stopped");
    expect(passedGate).toEqual([]);
  }, 30_000);
});

describe("kill switch mid-run: every desk loop checks before each order", () => {
  const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8").split("\n");
  /** Every order-making call in a desk: paper fills, paper shorts, live proposals (which then go through autoDecide). */
  const ORDER = /simulatePaper(Fill|ShortOpen)\(|from\("proposals"\)\.insert\(|^\s*\.insert\(\{\s*$/;
  const DESKS = [
    ["kraken-desk.server.ts", "Kraken desk (Re-entry and User data strategies, incl. My Kraken strategy)"],
    ["robinhood-desk.server.ts", "Robinhood desk"],
    ["pullback-desk.server.ts", "Pullback desk"],
    ["hedge-point-desk.server.ts", "Hedge Point desk"],
    ["short-desk.server.ts", "Short (paper) desk"],
    ["desk-run.server.ts", "Prediction-market desk"],
  ] as const;

  it.each(DESKS)("%s: each order call is preceded by a switch check in the same loop pass (%s)", (file) => {
    const lines = src(file);
    let orders = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!ORDER.test(lines[i]!)) continue;
      if (/^\s*\.insert\(\{\s*$/.test(lines[i]!) && !/from\("proposals"\)/.test(lines[i - 1] ?? "")) continue;
      if (file === "hedge-point-desk.server.ts" && /hedge_point_state/.test(lines[i]!)) continue;
      orders++;
      let check = -1, loop = -1;
      for (let j = i - 1; j >= 0 && j > i - 140; j--) {
        if (check < 0 && /if \(!\(await isRunning\(userId\)\)\)/.test(lines[j]!)) check = j;
        if (loop < 0 && /^\s*for \(|^\s*while \(/.test(lines[j]!)) loop = j;
      }
      expect(check, `${file}:${i + 1} has no switch check before it`).toBeGreaterThan(-1);
      expect(check, `${file}:${i + 1}: a loop starts after the switch check`).toBeGreaterThan(loop);
    }
    expect(orders).toBeGreaterThan(0);
  });

  it.each(DESKS)("%s: a live proposal is decided through autoDecide (which re-reads the switch)", (file) => {
    const text = src(file).join("\n");
    if (file === "short-desk.server.ts") {
      expect(text).not.toMatch(/autoDecide\(/);
      return;
    }
    expect(text).toMatch(/autoDecide\(row\.id, userId\)/);
  });

  it("confirmCore re-reads the switch immediately before the Kraken, Robinhood and prediction-market order calls", () => {
    const lines = src("approval.functions.ts");
    const kraken = lines.findIndex((l) => /return placeKrakenOrder\(proposal/.test(l));
    const check = lines.map((l, i) => i < kraken && /if \(!\(await isRunning\(proposal\.user_id\)\)\)/.test(l) ? i : -1).reduce((a, b) => Math.max(a, b), -1);
    const rh = lines.findIndex((l) => /return placeRobinhoodOrder\(proposal/.test(l));
    const poly = lines.findIndex((l, i) => i > check && /await placeLimitBuy\(\{/.test(l));
    expect(check).toBeGreaterThan(0);
    for (const at of [kraken, rh, poly]) {
      expect(at).toBeGreaterThan(check);
      expect(at - check).toBeLessThan(45);
    }
  });
});
