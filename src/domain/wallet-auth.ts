/**
 * The wallet is the login. Each address gets one account, keyed by an
 * address-shaped login handle that is never a mailbox and is never mailed.
 */

export const WALLET_LOGIN_DOMAIN = "wallet.temp-agency.local";

export const SIGN_IN_STATEMENT =
  "Sign in to TEMP Agency. This signature proves you control this address. It moves no funds, approves no token and places no order.";

export function walletEmail(address: string): string {
  return `${address.toLowerCase()}@${WALLET_LOGIN_DOMAIN}`;
}

/** The address an account signed in with, or null for a legacy email account. */
export function walletOfUser(
  user: { user_metadata?: Record<string, unknown> | null } | null,
): string | null {
  const raw = user?.user_metadata?.["wallet_address"];
  return typeof raw === "string" && /^0x[0-9a-f]{40}$/i.test(raw) ? raw.toLowerCase() : null;
}
