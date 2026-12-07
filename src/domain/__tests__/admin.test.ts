import { describe, expect, it, vi } from "vitest";
import {
  FOUNDER_WALLET,
  canAccessDailyRiskReview,
  canReadConsole,
  canReadRuleBooks,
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
    expect(canReadRuleBooks(role)).toBe(false);
  });

  it("the founder's verified wallet is super_admin even without a role row", () => {
    const role = resolveStaffRole({ roles: [], wallets: [FOUNDER_WALLET.toUpperCase().replace("0X", "0x")] });
    expect(role).toBe("super_admin");
    expect(canUseControls(role)).toBe(true);
    expect(canReadRuleBooks(role)).toBe(true);
  });

  it("support reads but cannot use controls; admin cannot either", () => {
    expect(canUseControls(resolveStaffRole({ roles: ["support"], wallets: [] }))).toBe(false);
    expect(canUseControls(resolveStaffRole({ roles: ["admin"], wallets: [] }))).toBe(false);
    expect(canReadRuleBooks(resolveStaffRole({ roles: ["support"], wallets: [] }))).toBe(false);
    expect(canReadRuleBooks(resolveStaffRole({ roles: ["admin"], wallets: [] }))).toBe(false);
    expect(canReadConsole(resolveStaffRole({ roles: ["support"], wallets: [] }))).toBe(true);
  });

  it("Daily risk review & updates is restricted to admin and super_admin only", () => {
    expect(canAccessDailyRiskReview("super_admin")).toBe(true);
    expect(canAccessDailyRiskReview("admin")).toBe(true);
    expect(canAccessDailyRiskReview("support")).toBe(false);
    expect(canAccessDailyRiskReview(null)).toBe(false);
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

  it("requireAdminRole rejects regular users and support, and allows admin and super_admin", async () => {
    const { requireAdminRole } = await import("@/lib/admin.server");
    const clientFor = (roles: string[], wallets: string[] = []) => ({
      rpc: vi.fn(async (_fn: string, args: { _role: string }) => ({ data: roles.includes(args._role), error: null })),
      from: () => ({ select: () => ({ eq: async () => ({ data: wallets.map((address) => ({ address })) }) }) }),
    });
    await expect(requireAdminRole(clientFor([]) as never, "u")).rejects.toThrow("Not found");
    await expect(requireAdminRole(clientFor(["support"]) as never, "u")).rejects.toThrow("Not found");
    await expect(requireAdminRole(clientFor(["admin"]) as never, "u")).resolves.toBe("admin");
    await expect(requireAdminRole(clientFor([], [FOUNDER_WALLET]) as never, "founder")).resolves.toBe("super_admin");
  });

  it("every Daily risk review and market updates server function file enforces requireAdminRole", async () => {
    const { readFileSync } = await import("node:fs");
    const files = [
      "../../lib/risk-review.functions.ts",
      "../../lib/market-conditions.functions.ts",
      "../../lib/risk-management.functions.ts",
      "../../lib/review-paper.functions.ts",
      "../../lib/review-opportunity.functions.ts",
      "../../lib/suggestion-cycles.functions.ts",
      "../../lib/suggestion-research.functions.ts",
    ];
    for (const rel of files) {
      const src = readFileSync(new URL(rel, import.meta.url), "utf8");
      const handlers = src.match(/createServerFn\(/g)?.length ?? 0;
      const guards = src.match(/await requireAdminRole\(/g)?.length ?? 0;
      expect(handlers).toBeGreaterThan(0);
      expect(guards).toBe(handlers);
    }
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

describe("admin controls", () => {
  const W = "0x1234567890abcdef1234567890abcdef12345678";
  it("a blank reason shows an error and sends no request", async () => {
    const { submitControl } = await import("@/domain/admin");
    const send = vi.fn(async () => ({ ok: true }));
    const r = await submitControl({ reason: "  ", wallet: W }, send);
    expect(r.sent).toBe(false);
    if (!r.sent) expect(r.check.field).toBe("reason");
    expect(send).not.toHaveBeenCalled();
  });
  it("an invalid wallet shows an error and sends no request", async () => {
    const { submitControl } = await import("@/domain/admin");
    const send = vi.fn(async () => ({ ok: true }));
    const r = await submitControl({ reason: "new support hire", wallet: "0x12" }, send);
    expect(r.sent).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
  it("a valid grant calls grantStaffRole once", async () => {
    const { submitControl } = await import("@/domain/admin");
    const grantStaffRole = vi.fn(async () => ({ ok: true, detail: "Granted admin to 0x1234…5678." }));
    const r = await submitControl({ reason: "new admin", wallet: W }, grantStaffRole);
    expect(r.sent).toBe(true);
    expect(grantStaffRole).toHaveBeenCalledTimes(1);
  });
  it("granting an existing role says it already has it", async () => {
    const { grantOutcome } = await import("@/domain/admin");
    expect(grantOutcome({ wallet: W, role: "admin", hasAccount: true, alreadyHas: true })?.detail).toBe("That wallet already has admin.");
    expect(grantOutcome({ wallet: W, role: "admin", hasAccount: false, alreadyHas: false })?.detail).toContain("/signup");
    expect(grantOutcome({ wallet: FOUNDER_WALLET, role: "admin", hasAccount: true, alreadyHas: false })?.detail).toContain("founder");
    expect(grantOutcome({ wallet: W, role: "admin", hasAccount: true, alreadyHas: false })).toBeNull();
  });
  it("no window.confirm, alert or prompt remains in src", async () => {
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = new URL("../../", import.meta.url).pathname;
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) { if (f !== "__tests__") walk(p); continue; }
        if (!/\.(tsx?|jsx?)$/.test(f) || /\.test\./.test(f)) continue;
        if (/\bwindow\.(confirm|alert|prompt)\s*\(|(^|[^.\w])(alert|prompt)\s*\(/m.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});
