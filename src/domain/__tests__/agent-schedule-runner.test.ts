import { beforeEach, describe, expect, it, vi } from "vitest";
const run = vi.hoisted(() => vi.fn());
vi.mock("@/lib/desk-run.server", () => ({ runDeskFor: run }));
import { runScheduledAgents } from "@/lib/agent-schedule.server";

function fakeDb(options: { claim?: boolean; enabled?: boolean; failRun?: boolean } = {}) {
  const now = Date.now();
  const calls: { name: string; data: unknown }[] = [];
  const db = {
    rpc: async (name: string, data: unknown) => { calls.push({ name, data }); return { data: name === "claim_desk_run" ? options.claim !== false : true, error: null }; },
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      let projection = "";
      q["select"] = (s: string) => { projection = s; return q; };
      for (const method of ["eq", "order", "limit"]) q[method] = () => q;
      q["update"] = (data: unknown) => { calls.push({ name: `update:${table}`, data }); return q; };
      const result = () => ({ error: null, data: table === "automation_settings"
        ? projection === "run_lease_until" ? { run_lease_until: new Date(now + 600_000).toISOString() } : { enabled: options.enabled !== false, interval_minutes: 15, venue: "kraken" }
        : table === "strategies" ? [{ kind: "reentry" }]
        : [
          { id: "a", temp_id: 25, schedule_enabled: true, schedule_interval_minutes: 15, schedule_last_run_at: null },
          { id: "b", temp_id: 26, schedule_enabled: false, schedule_interval_minutes: 1, schedule_last_run_at: null },
          { id: "c", temp_id: 27, schedule_enabled: true, schedule_interval_minutes: 60, schedule_last_run_at: new Date(now).toISOString() },
        ] });
      q["maybeSingle"] = async () => result();
      q["then"] = (resolve: (v: unknown) => unknown) => resolve(result());
      return q;
    },
  };
  return { db: db as never, calls, now };
}
const outcome = { proposed: 0, notes: ["No signal passed."], bookSizeSource: "PAPER" };
beforeEach(() => run.mockReset().mockResolvedValue(outcome));
describe("shared agent scheduler", () => {
  it("runs only the due enabled TEMP and persists its outcome", async () => {
    const { db, calls, now } = fakeDb();
    await runScheduledAgents({ supabase: db, userId: "holder", mode: "live", now, origin: "http://localhost:8080", venue: "kraken" });
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[0].tempId).toBe(25);
    expect(calls.find((c) => c.name === "finish_desk_run")?.data).toMatchObject({ _user_id: "holder", _assignment_id: "a", _status: "no_entry", _reason: "No signal passed." });
  });
  it("an overlapping claimed holder performs no entry work", async () => {
    const { db, now } = fakeDb({ claim: false });
    const result = await runScheduledAgents({ supabase: db, userId: "holder", mode: "live", now, origin: "http://localhost:8080" });
    expect(result.ran).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });
  it("schedule off is never switched on by running", async () => {
    const { db, calls, now } = fakeDb({ enabled: false });
    await runScheduledAgents({ supabase: db, userId: "holder", mode: "live", now, origin: "http://localhost:8080" });
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });
  it("failures are saved and the lease is released", async () => {
    run.mockRejectedValueOnce(new Error("Price unavailable"));
    const { db, calls, now } = fakeDb();
    await runScheduledAgents({ supabase: db, userId: "holder", mode: "live", now, origin: "http://localhost:8080" });
    expect(calls.find((c) => c.name === "finish_desk_run")?.data).toMatchObject({ _status: "failed", _reason: "Price unavailable" });
    expect(calls.at(-1)?.data).toEqual({ run_lease_token: null, run_lease_until: null });
  });
});