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

/** Controls (kill switch, pausing a desk, granting roles): super_admin only. */
export function canUseControls(role: StaffRole | null): boolean {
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
