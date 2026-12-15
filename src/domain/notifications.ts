import { canAccessDailyRiskReview, type StaffRole } from "./admin";

/**
 * Notification severities and the mapping from trading events. Pure.
 *
 * paper       green   anything on paper
 * live_low    yellow  live, low priority (a buy filled, a take-profit, a proposal, a risk review)
 * live_severe orange  live, severe (a stop-loss sold, a category turned Failing)
 * market      deep orange, ringed: Current Market Conditions update (NFA)
 * critical    red     an unprotected live position, an exit that failed 3+ times, or trading stopped (kill switch)
 */

export type Severity = "paper" | "live_low" | "live_severe" | "critical" | "market";
export const SEVERITY_ORDER: readonly Severity[] = ["critical", "live_severe", "market", "live_low", "paper"];
export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  live_severe: "Live, severe",
  live_low: "Live",
  paper: "Paper",
  market: "Market update (NFA)",
};

export type NotifyEvent =
  | { kind: "fill_buy"; mode: "live" | "paper" }
  | { kind: "fill_sell"; mode: "live" | "paper"; reason: "stop" | "target" | "other" }
  | { kind: "exit_failed"; failures: number }
  | { kind: "unprotected" }
  | { kind: "proposal"; mode: "live" | "paper" }
  | { kind: "risk_review" }
  | { kind: "category_failing" }
  | { kind: "trading_stopped" }
  | { kind: "market_conditions" }
  | { kind: "ai_model" };

export function severityOf(e: NotifyEvent): Severity {
  switch (e.kind) {
    case "fill_buy":
      return e.mode === "paper" ? "paper" : "live_low";
    case "fill_sell":
      return e.mode === "paper" ? "paper" : e.reason === "stop" ? "live_severe" : "live_low";
    case "exit_failed":
      return e.failures >= 3 ? "critical" : "live_severe";
    case "unprotected":
      return "critical";
    case "proposal":
      return e.mode === "paper" ? "paper" : "live_low";
    case "risk_review":
      return "live_low";
    case "category_failing":
      return "live_severe";
    case "trading_stopped":
      return "critical";
    case "market_conditions":
      return "market";
    case "ai_model":
      return "market";
  }
}

/** Unread counts per severity, in display order, only levels with unread items. */
export function unreadBadges(rows: readonly { severity: Severity; read: boolean }[]): { severity: Severity; count: number }[] {
  return SEVERITY_ORDER.map((severity) => ({ severity, count: rows.filter((r) => !r.read && r.severity === severity).length })).filter((b) => b.count > 0);
}

/** Notifications belonging to Daily risk review & updates. */
export function isDailyRiskReviewNotification(item: { readonly kind: string; readonly link: string | null }): boolean {
  return item.kind === "risk_review" || item.kind === "market_conditions" || /^\/(admin\/)?risk-review/.test(item.link ?? "");
}

/** Hides Daily risk review and market update notices from everyone except admin and super_admin. */
export function filterVisibleNotifications<T extends { readonly kind: string; readonly link: string | null }>(
  items: readonly T[],
  role: StaffRole | null,
): T[] {
  return canAccessDailyRiskReview(role) ? [...items] : items.filter((item) => !isDailyRiskReviewNotification(item));
}

/** Formats an ISO notification timestamp with a readable date and time in UTC. */
export function formatNotificationTimestamp(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "Time unknown";
  const d = new Date(ms);
  const date = d.toISOString().slice(0, 10);
  const time = d.toISOString().slice(11, 16);
  return `${date} · ${time} UTC`;
}
