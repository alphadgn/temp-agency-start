import { walletOfUser } from "@/domain/wallet-auth";

export const NEED_TEMP_MESSAGE = "You need at least one TEMP to enter";
export const HOLDINGS_UNREAD_MESSAGE = "Holdings could not be read. Try again.";

export type HolderAccessStatus = "allowed" | "none" | "unknown";

/** One TEMP minimum. An unreadable count is not treated as zero. */
export function holderAccessStatus(count: { held: number | null; unreadable: boolean }): HolderAccessStatus {
  if (count.unreadable || count.held === null) return "unknown";
  if (count.held < 1) return "none";
  return "allowed";
}

export function holderGateHref(status: "none" | "unknown"): string {
  return status === "none" ? "/?need=temp" : "/?need=unknown";
}

export function needMessage(need: string | null): string | null {
  if (need === "temp") return NEED_TEMP_MESSAGE;
  if (need === "unknown") return HOLDINGS_UNREAD_MESSAGE;
  return null;
}

export type HolderPageDecision =
  | { kind: "allow" }
  | { kind: "connect" }
  | { kind: "home"; href: string };

/**
 * No wallet goes to the connect dialog. A wallet with no TEMP goes home.
 * A failed holding read goes home without claiming the wallet is empty.
 */
export function holderPageDecision(input: {
  authError: boolean;
  user: { user_metadata?: Record<string, unknown> | null } | null;
  status: HolderAccessStatus | null;
}): HolderPageDecision {
  if (input.authError || !walletOfUser(input.user)) return { kind: "connect" };
  if (input.status === "allowed") return { kind: "allow" };
  return { kind: "home", href: holderGateHref(input.status === "none" ? "none" : "unknown") };
}
