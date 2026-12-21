import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const fake = vi.hoisted(() => ({
  effect: null as null | (() => (() => void) | undefined),
  changed: null as null | (() => void),
  status: null as null | ((status: string) => void),
  invalidate: vi.fn(), remove: vi.fn(), channel: vi.fn(), state: vi.fn(),
  cached: { dataUpdatedAt: 0, fetchStatus: "idle", isInvalidated: false },
}));
vi.mock("react", () => ({ useEffect: (fn: () => (() => void) | undefined) => { fake.effect = fn; }, useState: () => ["Connecting live updates", fake.state] }));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: fake.invalidate, getQueryState: () => fake.cached }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { channel: fake.channel, removeChannel: fake.remove } }));
import { EMPLOYEE_QUERY_KEYS, useEmployeeLive } from "../employee-live";

describe("private employee live updates", () => {
  beforeEach(() => {
    vi.useFakeTimers(); vi.clearAllMocks();
    fake.cached.dataUpdatedAt = Date.now();
    fake.channel.mockImplementation(() => ({
      on: (_type: string, _filter: unknown, fn: () => void) => {
        fake.changed = fn;
        return { subscribe: (fn: (status: string) => void) => { fake.status = fn; return {}; } };
      },
    }));
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    vi.stubGlobal("document", { addEventListener: vi.fn(), removeEventListener: vi.fn(), visibilityState: "visible" });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("joins only the signed-in owner's private topic", () => {
    useEmployeeLive("owner-id", vi.fn()); fake.effect?.();
    expect(fake.channel).toHaveBeenCalledWith("employee-cards:owner-id", { config: { private: true } });
  });
  it("one burst refreshes all card/detail sources and the ledger once", () => {
    const reload = vi.fn(); useEmployeeLive("owner", reload); fake.effect?.();
    fake.changed?.(); fake.changed?.(); fake.changed?.();
    vi.advanceTimersByTime(250);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(fake.invalidate).toHaveBeenCalledTimes(EMPLOYEE_QUERY_KEYS.length);
    expect(fake.invalidate).toHaveBeenCalledWith({ queryKey: ["employee-positions"] });
    expect(fake.invalidate).toHaveBeenCalledWith({ queryKey: ["agent-commissions"] });
  });
  it("recovers missed events on reconnect but skips a fresh first subscription", () => {
    const reload = vi.fn(); useEmployeeLive("owner", reload); fake.effect?.();
    fake.status?.("SUBSCRIBED"); vi.advanceTimersByTime(250); expect(reload).not.toHaveBeenCalled();
    fake.status?.("CHANNEL_ERROR"); expect(fake.state).toHaveBeenLastCalledWith("Live updates reconnecting; periodic refresh active");
    fake.status?.("SUBSCRIBED"); vi.advanceTimersByTime(250); expect(reload).toHaveBeenCalledTimes(1);
  });
  it("removes the subscription and cancels pending refresh on unmount", () => {
    const reload = vi.fn(); useEmployeeLive("owner", reload); const cleanup = fake.effect?.();
    fake.changed?.(); cleanup?.(); vi.advanceTimersByTime(250);
    expect(reload).not.toHaveBeenCalled(); expect(fake.remove).toHaveBeenCalledTimes(1);
  });
});
