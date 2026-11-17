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

/** A server call with no wallet in the user metadata is not a login. */
export function walletSessionProblem(
  user: { user_metadata?: Record<string, unknown> | null } | null,
): string | null {
  if (!user) return "Unauthorized: No user";
  if (!walletOfUser(user)) return "Unauthorized: wallet login required";
  return null;
}

/** The site's own hosts: a sign-in message made on any of them is accepted. */
export const SITE_HOSTS = ["tempagency.wtf", "www.tempagency.wtf", "temp-agency-start.lovable.app"] as const;

/**
 * Hosts a sign-in message may name: the site's own hosts, any configured in
 * SIWE_DOMAINS, and the host this request arrived on (preview, local). A
 * message made for anywhere else is refused, so a lookalike site cannot reuse
 * a signature.
 */
export function siweAllowedDomains(input: {
  readonly configured: string | undefined;
  readonly requestUrl: string;
  readonly headers: { get(name: string): string | null };
}): string[] {
  const out = new Set<string>(SITE_HOSTS);
  for (const d of (input.configured ?? "").split(",")) if (d.trim()) out.add(d.trim().toLowerCase());
  try {
    out.add(new URL(input.requestUrl).host.toLowerCase());
  } catch {
    /* no URL: the fixed hosts still apply */
  }
  for (const h of ["host", "x-forwarded-host"]) {
    const v = input.headers.get(h)?.split(",")[0]?.trim().toLowerCase();
    if (v) out.add(v);
  }
  return [...out];
}
