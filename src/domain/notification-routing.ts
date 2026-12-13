/** Where a notification opens. Pure. */
export function tradeAnchor(tempId: number, pair: string): string {
  return `trade-${tempId}-${pair.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
}
/** Daily risk review & updates was removed 2026-12-13; the review lives on the admin-only screen. */
export const RISK_REVIEW_PATH = "/admin/risk-review";
export const RISK_REVIEW_HREF = "/admin/risk-review#suggestions";
export const MARKET_CONDITIONS_HREF = "/strategy/signals#market-conditions";
export function proposalHref(proposalId: string): string {
  return `/dashboard#proposal-${proposalId}`;
}
/** Older notices kept generic links: send them to the specific destination by kind. */
export function notificationHref(item: { kind: string; link: string | null }): string | null {
  if (item.kind === "market_conditions") return MARKET_CONDITIONS_HREF;
  if (item.kind === "risk_review" && (!item.link || item.link === RISK_REVIEW_PATH || item.link.startsWith("/risk-review"))) return RISK_REVIEW_HREF;
  if ((item.link ?? "").startsWith("/risk-review")) return RISK_REVIEW_HREF;
  if ((item.kind === "fill_buy" || item.kind === "fill_sell") && !item.link) return "/dashboard#open-positions";
  if (item.kind === "proposal" && !item.link) return "/dashboard#proposals";
  return item.link;
}
/** Scroll to a hash target once it renders, falling back to a section id. */
export function hashTarget(hash: string): { id: string; fallback: string | null } {
  const id = hash.replace(/^#/, "");
  if (id === "suggestions") return { id, fallback: "latest-review" };
  if (id.startsWith("trade-")) return { id, fallback: "open-positions" };
  if (id.startsWith("proposal-")) return { id, fallback: "proposals" };
  return { id, fallback: null };
}

/** Splits an internal notification link into pathname and hash (with leading # or empty string). */
export function parseNotificationHref(href: string): { path: string; hash: string } {
  const idx = href.indexOf("#");
  if (idx === -1) return { path: href, hash: "" };
  return { path: href.slice(0, idx) || "/", hash: href.slice(idx) };
}
