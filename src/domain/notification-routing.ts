/** Where a notification opens. Pure. */
export function tradeAnchor(tempId: number, pair: string): string {
  return `trade-${tempId}-${pair.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}
export const RISK_REVIEW_HREF = "/risk-review#suggestions";
export function proposalHref(proposalId: string): string {
  return `/dashboard#proposal-${proposalId}`;
}
/** Older notices kept generic links: send them to the specific destination by kind. */
export function notificationHref(item: { kind: string; link: string | null }): string | null {
  if (item.kind === "risk_review" && (item.link === "/risk-review" || !item.link)) return RISK_REVIEW_HREF;
  if ((item.kind === "fill_buy" || item.kind === "fill_sell") && !item.link) return "/dashboard#open-positions";
  if (item.kind === "proposal" && !item.link) return "/dashboard#proposals";
  return item.link;
}
/** Scroll to a hash target once it renders, falling back to a section id. */
export function hashTarget(hash: string): { id: string; fallback: string | null } {
  const id = hash.replace(/^#/, "");
  if (id.startsWith("trade-")) return { id, fallback: "open-positions" };
  if (id.startsWith("proposal-")) return { id, fallback: "proposals" };
  return { id, fallback: null };
}
