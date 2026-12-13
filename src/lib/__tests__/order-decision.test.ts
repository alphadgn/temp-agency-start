import { expect, it, vi } from "vitest";
import { EntryCheckRefused, guardFinalEntryCheck, withOrderDecisionLease, type DecisionLeaseStore } from "../order-decision.server";
it("allows only one simultaneous holder decision to enter its risk/send path", async () => {
  let owner: string | null = null;
  const store: DecisionLeaseStore = {
    claim: async (token) => { if (owner) return false; owner = token; return true; },
    refresh: async (token) => owner === token,
    release: async (token) => { if (owner === token) owner = null; },
  };
  let finish!: () => void;
  const waiting = new Promise<void>((resolve) => { finish = resolve; });
  const sends: string[] = [];
  const first = withOrderDecisionLease(store, () => "busy", async (check) => { await waiting; await check(); sends.push("first"); return "sent"; });
  const second = await withOrderDecisionLease(store, () => "busy", async () => { sends.push("second"); return "sent"; });
  expect(second).toBe("busy"); finish(); expect(await first).toBe("sent"); expect(sends).toEqual(["first"]);
});
it("expired lease refuses before send and still releases its own token", async () => {
  const release = vi.fn(async () => {}), send = vi.fn();
  await expect(withOrderDecisionLease({ claim: async () => true, refresh: async () => false, release }, () => "busy", async (check) => { await check(); send(); return "sent"; })).rejects.toBeInstanceOf(EntryCheckRefused);
  expect(send).not.toHaveBeenCalled(); expect(release).toHaveBeenCalledOnce();
});
it("releases after a failed decision and does not mask an accepted order on release failure", async () => {
  const store = { claim: async () => true, refresh: async () => true, release: vi.fn(async () => { throw new Error("unavailable"); }) };
  expect(await withOrderDecisionLease(store, () => "busy", async () => "accepted")).toBe("accepted");
  await expect(withOrderDecisionLease(store, () => "busy", async () => { throw new Error("risk refused"); })).rejects.toThrow("risk refused");
  expect(store.release).toHaveBeenCalledTimes(2);
});

it("unreadable final account checks fail before send with a known refusal", async () => {
  const send = vi.fn();
  await expect((async () => { await guardFinalEntryCheck(async () => { throw new Error("read failed"); }); send(); })()).rejects.toBeInstanceOf(EntryCheckRefused);
  expect(send).not.toHaveBeenCalled();
});
