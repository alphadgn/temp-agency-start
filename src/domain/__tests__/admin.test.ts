import { describe, expect, it, vi } from "vitest";
import {
  FOUNDER_WALLET,
  canReadConsole,
  canUseControls,
  grantProblem,
  killSwitchRefusal,
  maskEmail,
  resolveStaffRole,
  revokeProblem,
} from "@/domain/admin";

describe("staff access", () => {
  it("a non-admin gets no console and no controls", () => {
    const role = resolveStaffRole({ roles: [], wallets: ["0x1111111111111111111111111111111111111111"] });
    expect(role).toBeNull();
    expect(canReadConsole(role)).toBe(false);
    expect(canUseControls(role)).toBe(false);
  });

  it("the founder's verified wallet is super_admin even without a role row", () => {
    const role = resolveStaffRole({ roles: [], wallets: [FOUNDER_WALLET.toUpperCase().replace("0X", "0x")] });
    expect(role).toBe("super_admin");
    expect(canUseControls(role)).toBe(true);
  });

  it("support reads but cannot use controls; admin cannot either", () => {
    expect(canUseControls(resolveStaffRole({ roles: ["support"], wallets: [] }))).toBe(false);
    expect(canUseControls(resolveStaffRole({ roles: ["admin"], wallets: [] }))).toBe(false);
    expect(canReadConsole(resolveStaffRole({ roles: ["support"], wallets: [] }))).toBe(true);
  });

  it("super_admin can never be granted or revoked, so never from the founder", () => {
    expect(grantProblem("super_admin")).not.toBeNull();
    expect(revokeProblem({ role: "super_admin", targetWallets: [FOUNDER_WALLET] })).not.toBeNull();
    expect(grantProblem("admin")).toBeNull();
  });

  it("emails are masked", () => {
    expect(maskEmail("jane@gmail.com")).toBe("j***@gmail.com");
  });
});

describe("global kill switch", () => {
  it("blocks live placement only", () => {
    expect(killSwitchRefusal(true, "live")).not.toBeNull();
    expect(killSwitchRefusal(true, "paper")).toBeNull();
    expect(killSwitchRefusal(false, "live")).toBeNull();
  });
});

describe("admin server functions", () => {
  it("staffRoleOf returns null for a caller with no roles and no founder wallet", async () => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const supabase = {
      rpc: vi.fn(async () => ({ data: false, error: null })),
      from: () => ({ select: () => ({ eq: async () => ({ data: [{ address: "0x2222222222222222222222222222222222222222" }] }) }) }),
    };
    expect(await staffRoleOf(supabase as never, "u")).toBeNull();
  });

  it("staffRoleOf returns super_admin for the founder", async () => {
    const { staffRoleOf } = await import("@/lib/admin.server");
    const supabase = {
      rpc: vi.fn(async () => ({ data: false, error: null })),
      from: () => ({ select: () => ({ eq: async () => ({ data: [{ address: FOUNDER_WALLET }] }) }) }),
    };
    expect(await staffRoleOf(supabase as never, "founder")).toBe("super_admin");
  });

  it("confirmCore checks the kill switch before anything is sent", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../../lib/approval.functions.ts", import.meta.url), "utf8");
    const core = src.slice(src.indexOf("async function confirmCore("));
    const kill = core.indexOf("killSwitchActive()");
    const claim = core.indexOf('state: "placing"');
    expect(kill).toBeGreaterThan(0);
    expect(kill).toBeLessThan(claim);
    const desk = readFileSync(new URL("../../lib/desk-run.server.ts", import.meta.url), "utf8");
    expect(desk).toContain("killSwitchActive()");
  });
});
