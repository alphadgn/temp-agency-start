/**
 * What an emailed reject link may do when its page is opened. Opening a page is
 * a read: mail gateways and link scanners fetch every URL in a message, so a
 * decision needs a deliberate click. Nothing here places or changes anything.
 */
export type RejectLinkStatus = "unknown_token" | "already_decided" | "awaiting_click";

export function rejectLinkStatus(proposal: { readonly state: string } | null): RejectLinkStatus {
  if (!proposal) return "unknown_token";
  return proposal.state === "pending" ? "awaiting_click" : "already_decided";
}
