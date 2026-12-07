/**
 * Staff access rules. Pure: the server feeds in the caller's role rows (read
 * through has_role) and their SIWE-verified linked wallets.
 */

export const FOUNDER_WALLET = "0xd796bd30280ac676a1a2f01b3c0279f786ed33c0";

export type StaffRole = "super_admin" | "admin" | "support";
export const GRANTABLE_ROLES = ["admin", "support"] as const;
export type GrantableRole = (typeof GRANTABLE_ROLES)[number];

export function isFounderWallet(wallets: readonly string[]): boolean {
  return wallets.some((w) => w.toLowerCase() === FOUNDER_WALLET);
}

/** The strongest role the caller holds, or null. The founder's wallet is always super_admin. */
export function resolveStaffRole(input: {
  readonly roles: readonly string[];
  readonly wallets: readonly string[];
}): StaffRole | null {
  if (isFounderWallet(input.wallets)) return "super_admin";
  if (input.roles.includes("super_admin")) return "super_admin";
  if (input.roles.includes("admin")) return "admin";
  if (input.roles.includes("support")) return "support";
  return null;
}

/** Reading the console: any staff role. */
export function canReadConsole(role: StaffRole | null): boolean {
  return role !== null;
}

/** Daily risk review & updates: admin and super_admin only (not support or regular holders). */
export function canAccessDailyRiskReview(role: StaffRole | null): role is "super_admin" | "admin" {
  return role === "super_admin" || role === "admin";
}

/** Controls (kill switch, pausing a desk, granting roles): super_admin only. */
export function canUseControls(role: StaffRole | null): boolean {
  return role === "super_admin";
}

/** Rule Books in the admin console. Super admin only. Holders, support and admin do not see them. */
export function canReadRuleBooks(role: StaffRole | null): boolean {
  return role === "super_admin";
}

export function grantProblem(role: string): string | null {
  if (role === "super_admin") return "super_admin cannot be granted.";
  if (!(GRANTABLE_ROLES as readonly string[]).includes(role)) return "Unknown role.";
  return null;
}

export function revokeProblem(input: { readonly role: string; readonly targetWallets: readonly string[] }): string | null {
  if (input.role === "super_admin") return "super_admin cannot be revoked.";
  if (isFounderWallet(input.targetWallets) && input.role === "super_admin") return "The founder's role cannot be revoked.";
  return grantProblem(input.role);
}

/** The global kill switch stops live placement only; paper never reaches a venue. */
export function killSwitchRefusal(active: boolean, mode: string): string | null {
  return active && mode === "live" ? "Live order placement is paused app-wide by the operator." : null;
}

/** j***@gmail.com. Never the full address. */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return "";
  const at = email.indexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

export function shortWallet(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export const WALLET_PATTERN = /^0x[0-9a-fA-F]{40}$/;

/** Each control's own reason: 3 to 300 characters after trimming. */
export function reasonProblem(reason: string): string | null {
  const n = reason.trim().length;
  if (n < 3) return "Give a reason of at least 3 characters.";
  if (n > 300) return "Keep the reason under 300 characters.";
  return null;
}

export function walletProblem(wallet: string): string | null {
  return WALLET_PATTERN.test(wallet.trim()) ? null : "Enter a full wallet address: 0x and 40 hex characters.";
}

export type ControlField = "reason" | "wallet";
export type ControlCheck = { readonly field: ControlField; readonly error: string } | null;

/** The first invalid field of a control, or null when it may be sent. */
export function checkControl(input: { readonly reason: string; readonly wallet?: string }): ControlCheck {
  if (input.wallet !== undefined) {
    const w = walletProblem(input.wallet);
    if (w) return { field: "wallet", error: w };
  }
  const r = reasonProblem(input.reason);
  return r ? { field: "reason", error: r } : null;
}

/**
 * Validate, then send once. An invalid control never sends a request; the
 * caller shows the error next to the field.
 */
export async function submitControl<T>(
  input: { readonly reason: string; readonly wallet?: string },
  send: () => Promise<T>,
): Promise<{ readonly sent: false; readonly check: NonNullable<ControlCheck> } | { readonly sent: true; readonly result: T }> {
  const check = checkControl(input);
  if (check) return { sent: false, check };
  return { sent: true, result: await send() };
}

/** What granting a role would do, before any write. null means: write it. */
export function grantOutcome(input: {
  readonly wallet: string;
  readonly role: string;
  readonly hasAccount: boolean;
  readonly alreadyHas: boolean;
}): { readonly ok: false; readonly detail: string } | null {
  const problem = grantProblem(input.role);
  if (problem) return { ok: false, detail: problem };
  if (isFounderWallet([input.wallet])) return { ok: false, detail: "That's the founder's wallet. It is already super admin." };
  if (!input.hasAccount) return { ok: false, detail: "No account has verified that wallet. They must sign up at /signup first." };
  if (input.alreadyHas) return { ok: false, detail: `That wallet already has ${input.role}.` };
  return null;
}
