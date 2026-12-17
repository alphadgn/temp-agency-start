import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { emptyScanFacts, type ClearedSetup } from "@/domain/bell-pipeline";
import { dueBell } from "@/domain/bell-run";
import { thinkTankCycleSlot } from "@/domain/muse-qc";
import { recordBellOffering } from "@/lib/bell-offering.server";
import { dispatchMuseCycleWebhook, runThinkTankCycleIfDue, type ThinkTankCycleIO } from "@/lib/think-tank-cycle.server";

// The offering writer is a database write; the cycle only needs it to succeed here.
vi.mock("@/lib/bell-offering.server", () => ({
  recordBellOffering: vi.fn(async () => undefined),
}));

const now = Date.parse("2026-12-14T07:51:00.000Z");

function io(partial: Partial<ThinkTankCycleIO> = {}): ThinkTankCycleIO & { calls: string[] } {
  const calls: string[] = [];
  const base: ThinkTankCycleIO = {
    async findCycle() {
      calls.push("find");
      return null;
    },
    async insertCycle() {
      calls.push("insert");
      return { id: "cycle-1" };
    },
    async updateCycle() {
      calls.push("update");
    },
    async runMarket() {
      calls.push("market");
      return { ran: true, errors: [], complete: true, facts: emptyScanFacts() };
    },
    async recordOutcome() {
      calls.push("outcome");
    },
    async indicatorRows() {
      return [{ price: 100, spreadPct: 0.2 }];
    },
    async dispatch() {
      calls.push("webhook");
      return { sent: true };
    },
    async notifyReport() {},
  };
  return { calls, ...base, ...partial };
}

describe("think tank cycle", () => {
  it("runs once per slot and does not run the scan again", async () => {
    const port = io();
    const first = await runThinkTankCycleIfDue(now, port);
    expect(first).toMatchObject({ ran: true, slot: dueBell(now)?.slotKey, status: "awaiting_muse", webhookSent: true });
    expect(port.calls.filter((call) => call === "outcome")).toHaveLength(1);
    expect(port.calls.filter((call) => call === "market")).toHaveLength(1);
    const second = await runThinkTankCycleIfDue(now, io({
      async findCycle() {
        return { id: "cycle-1", status: "awaiting_muse" };
      },
      async runMarket() {
        throw new Error("should not scan again");
      },
    }));
    expect(second.ran).toBe(false);
    expect(second.status).toBe("awaiting_muse");
  });

  it("sends the Muse webhook with bearer and HMAC when a secret is set, and ignores a failed ping", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response("ok", { status: 200 }));
    const payload = { event: "think_tank_awaiting_muse", slot_key: "2026-11-07T04:00:00.000Z", mcp_path: "/mcp/think-tank" };
    const sent = await dispatchMuseCycleWebhook(payload, { url: "https://muse.example/cycle", secret: "hook-secret" }, fetchImpl);
    expect(sent.sent).toBe(true);
    const init = fetchImpl.mock.calls[0]?.[1];
    if (!init || !init.headers || typeof init.body !== "string") throw new Error("webhook request was not sent");
    const body = String(init.body);
    expect((init.headers as Record<string, string>)["authorization"]).toBe("Bearer hook-secret");
    expect((init.headers as Record<string, string>)["x-muse-signature"]).toBe(createHmac("sha256", "hook-secret").update(body).digest("hex"));
    expect(await dispatchMuseCycleWebhook(payload, { url: "" }, fetchImpl)).toEqual({ sent: false });
    const failing = vi.fn(async () => {
      throw new Error("down");
    });
    expect(await dispatchMuseCycleWebhook(payload, { url: "https://muse.example/cycle" }, failing)).toEqual({ sent: false });
    const port = io({
      async dispatch() {
        return dispatchMuseCycleWebhook(payload, { url: "https://muse.example/cycle" }, failing);
      },
    });
    const cycle = await runThinkTankCycleIfDue(now, port);
    expect(cycle.status).toBe("awaiting_muse");
    expect(cycle.webhookSent).toBe(false);
  });

  it("does not open a bell cycle from a wake outside the scan window", async () => {
    const port = io();
    const outside = Date.parse("2026-12-14T12:00:00.000Z");
    const result = await runThinkTankCycleIfDue(outside, port);
    expect(result).toMatchObject({ ran: false, status: "outside_window" });
    expect(port.calls).not.toContain("insert");
    expect(port.calls).not.toContain("market");
  });

  it("still opens the active bell during the one-hour catch-up after the review", async () => {
    const port = io();
    const catchUp = Date.parse("2026-12-14T08:20:00.000Z");
    const result = await runThinkTankCycleIfDue(catchUp, port);
    expect(dueBell(catchUp)?.session).toBe("london");
    expect(result).toMatchObject({ ran: true, slot: dueBell(catchUp)?.slotKey, status: "awaiting_muse" });
    expect(port.calls).toContain("market");
  });
});


function passingFacts() {
  return { researchRan: true, pairsRead: 20, factChecked: 1, factUnverified: 0, factCorrected: 0, qcChecked: 1, qcFailed: 0,
    internRan: true, sizingApplied: true,
    cleared: [{ findingKey: "k", title: "BTC long", rationale: "r", asset: "BTC", pair: "XBTUSD", price: 100, stop: 96.5, target: 110 }] };
}

describe("cycle report notice", () => {
  it("sends one notice for the session once the cycle is filed with a passing setup", async () => {
    const notifyReport = vi.fn(async () => {});
    const result = await runThinkTankCycleIfDue(now, io({ notifyReport, async runMarket() { return { ran: true, complete: true, errors: [], facts: passingFacts() }; } }));
    expect(result.status).toBe("awaiting_muse");
    expect(notifyReport).toHaveBeenCalledTimes(1);
    expect(notifyReport).toHaveBeenCalledWith({ slotKey: thinkTankCycleSlot(now).slotKey, session: "london" });
  });
  it("sends nothing when the scan completes with no passing setup", async () => {
    const notifyReport = vi.fn(async () => {});
    const none = await runThinkTankCycleIfDue(now, io({ notifyReport }));
    expect(none.status).toBe("awaiting_muse");
    const qcFailed = { ...passingFacts(), qcFailed: 1, cleared: [] };
    await runThinkTankCycleIfDue(now, io({ notifyReport, async runMarket() { return { ran: true, complete: true, errors: [], facts: qcFailed }; } }));
    expect(notifyReport).not.toHaveBeenCalled();
  });
  it("sends nothing for an incomplete scan or a cycle already filed", async () => {
    const notifyReport = vi.fn(async () => {});
    await runThinkTankCycleIfDue(now, io({ notifyReport, async runMarket() { return { ran: true, complete: false, errors: [], facts: passingFacts() }; } }));
    await runThinkTankCycleIfDue(now, io({ notifyReport, async findCycle() { return { id: "cycle-1", status: "awaiting_muse" }; } }), { resume: true });
    expect(notifyReport).not.toHaveBeenCalled();
  });
  it("a notice that fails does not fail the cycle", async () => {
    const result = await runThinkTankCycleIfDue(now, io({ async runMarket() { return { ran: true, complete: true, errors: [], facts: passingFacts() }; }, async notifyReport() { throw new Error("down"); } }));
    expect(result).toMatchObject({ status: "awaiting_muse", webhookSent: true });
  });
});

describe("bell progress recovery", () => {
  it("keeps a partial scan running and never hands it to Muse", async () => {
    const port = io({ async runMarket() { return { ran: true, complete: false, errors: [], facts: emptyScanFacts() }; } });
    expect(await runThinkTankCycleIfDue(now, port)).toMatchObject({ status: "running", webhookSent: false });
    expect(port.calls).not.toContain("webhook");
  });
  it("resumes a failed cycle with its existing id when explicitly claimed", async () => {
    const port = io({ async findCycle() { return { id: "cycle-1", status: "failed" }; } });
    expect(await runThinkTankCycleIfDue(now, port, { resume: true })).toMatchObject({ status: "awaiting_muse" });
    expect(port.calls).not.toContain("insert");
    expect(port.calls).toContain("market");
  });
  it("never re-runs a completed in-app cycle even under recovery", async () => {
    const port = io({ async findCycle() { return { id: "cycle-1", status: "awaiting_muse" }; } });
    expect((await runThinkTankCycleIfDue(now, port, { resume: true })).ran).toBe(false);
    expect(port.calls).not.toContain("market");
  });
});

describe("assembled slot facts", () => {
  it("offers a setup cleared before the final batch and completes the Intern only after it ran", async () => {
    const setup: ClearedSetup = {
      findingKey: "top20:BTC",
      title: "BTC long",
      rationale: "Cleared in batch 1.",
      asset: "BTC",
      pair: "XBTUSD",
      price: 100,
      stop: 97,
      target: 120,
    };
    const patches: Record<string, unknown>[] = [];
    vi.mocked(recordBellOffering).mockClear();
    const filed = await runThinkTankCycleIfDue(now, io({
      async updateCycle(_id, patch) {
        patches.push(patch);
      },
      async runMarket() {
        return {
          ran: true,
          errors: [],
          complete: true,
          facts: {
            ...emptyScanFacts(),
            researchRan: true,
            pairsRead: 20,
            factChecked: 20,
            factUnverified: 19,
            qcChecked: 20,
            qcFailed: 19,
            cleared: [setup],
            internRan: true,
            sizingApplied: true,
          },
        };
      },
    }));
    expect(filed.status).toBe("awaiting_muse");
    expect(vi.mocked(recordBellOffering)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordBellOffering).mock.calls[0]?.[0]).toMatchObject({ findingKey: "top20:BTC" });
    const stages = patches.find((patch) => patch["stages"])?.["stages"] as { intern: { status: string } };
    expect(stages.intern.status).toBe("completed");

    patches.length = 0;
    vi.mocked(recordBellOffering).mockClear();
    await runThinkTankCycleIfDue(now, io({
      async updateCycle(_id, patch) {
        patches.push(patch);
      },
      async runMarket() {
        return { ran: true, errors: [], complete: true, facts: { ...emptyScanFacts(), researchRan: true, pairsRead: 20, internRan: false } };
      },
    }));
    const quiet = patches.find((patch) => patch["stages"])?.["stages"] as { intern: { status: string; completed_at: string | null } };
    expect(quiet.intern.status).not.toBe("completed");
    expect(quiet.intern.completed_at).toBeNull();
    expect(vi.mocked(recordBellOffering)).not.toHaveBeenCalled();
  });
});
