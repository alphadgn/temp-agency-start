import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

import { dispatchMuseCycleWebhook, runThinkTankCycleIfDue, type ThinkTankCycleIO } from "@/lib/think-tank-cycle.server";
import { thinkTankCycleSlot } from "@/domain/muse-qc";

const now = Date.parse("2026-11-07T07:50:00.000Z");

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
      return { ran: true, errors: [], complete: true };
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
    expect(first).toMatchObject({ ran: true, slot: thinkTankCycleSlot(now).slotKey, status: "awaiting_muse", webhookSent: true });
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
});


describe("cycle report notice", () => {
  it("sends one notice for the session once the cycle is filed", async () => {
    const notifyReport = vi.fn(async () => {});
    const result = await runThinkTankCycleIfDue(now, io({ notifyReport }));
    expect(result.status).toBe("awaiting_muse");
    expect(notifyReport).toHaveBeenCalledTimes(1);
    expect(notifyReport).toHaveBeenCalledWith({ slotKey: thinkTankCycleSlot(now).slotKey, session: "london" });
  });
  it("sends nothing for an incomplete scan or a cycle already filed", async () => {
    const notifyReport = vi.fn(async () => {});
    await runThinkTankCycleIfDue(now, io({ notifyReport, async runMarket() { return { ran: true, complete: false, errors: [] }; } }));
    await runThinkTankCycleIfDue(now, io({ notifyReport, async findCycle() { return { id: "cycle-1", status: "awaiting_muse" }; } }), { resume: true });
    expect(notifyReport).not.toHaveBeenCalled();
  });
  it("a notice that fails does not fail the cycle", async () => {
    const result = await runThinkTankCycleIfDue(now, io({ async notifyReport() { throw new Error("down"); } }));
    expect(result).toMatchObject({ status: "awaiting_muse", webhookSent: true });
  });
});

describe("bell progress recovery", () => {
  it("keeps a partial scan running and never hands it to Muse", async () => {
    const port = io({ async runMarket() { return { ran: true, complete: false, errors: [] }; } });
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
