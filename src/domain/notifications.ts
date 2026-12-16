import { canAccessDailyRiskReview, type StaffRole } from "./admin";
import { BELL_SESSION_LABEL, type BellSession } from "./bell-scans";
import { thinkTankReportHref } from "./notification-routing";

/**
 * Notification severities and the mapping from trading events. Pure.
 *
 * paper       green   anything on paper
 * live_low    yellow  live, low priority (a buy filled, a take-profit, a proposal)
 * live_severe orange  live, severe (a stop-loss sold, a category turned Failing)
 * market      deep orange, ringed: Current Market Conditions update (NFA)
 * critical    red     an unprotected live position, an exit that failed 3+ times, or trading stopped (kill switch)
 * think_tank_london / think_tank_new_york  Think Tank Cycle Reports, one group per session, never mixed with trade alerts
 */

export type Severity = "paper" | "live_low" | "live_severe" | "critical" | "market" | "think_tank_london" | "think_tank_new_york";
/** Reports are informational, so they rank below every trade alert. */
export const SEVERITY_ORDER: readonly Severity[] = ["critical", "live_severe", "market", "live_low", "paper", "think_tank_london", "think_tank_new_york"];
export const SEVERITY_LABEL: Record<Severity, string> = {
  critical: "Critical",
  live_severe: "Live, severe",
  live_low: "Live",
  paper: "Paper",
  market: "Market update (NFA)",
  think_tank_london: "Think Tank Cycle Reports · London",
  think_tank_new_york: "Think Tank Cycle Reports · New York",
};

export type NotifyEvent =
  | { kind: "fill_buy"; mode: "live" | "paper" }
  | { kind: "fill_sell"; mode: "live" | "paper"; reason: "stop" | "target" | "other" }
  | { kind: "exit_failed"; failures: number }
  | { kind: "unprotected" }
  | { kind: "proposal"; mode: "live" | "paper" }
  | { kind: "think_tank_cycle"; session: BellSession }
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
    case "think_tank_cycle":
      return e.session === "london" ? "think_tank_london" : "think_tank_new_york";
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

/**
 * The notice sent when a session's Think Tank cycle is filed by the Chief of
 * Staff. One per session and bell; `filed` is null when the count was unreadable.
 */
export function thinkTankCycleNotice(session: BellSession, filed: number | null, slotKey: string): { title: string; body: string; link: string; dedupeKey: string } {
  const place = BELL_SESSION_LABEL[session];
  const count =
    filed === null
      ? `The ${place} scan is complete.`
      : filed === 0
        ? `No qualifying setup was filed for the ${place} open.`
        : `${filed} ${filed === 1 ? "setup" : "setups"} filed by the Chief of Staff for the ${place} open.`;
  return {
    title: `Think Tank Cycle Report · ${place} is ready`,
    body: `${count} Informational only. No order was placed.`,
    link: thinkTankReportHref(session),
    dedupeKey: `think-tank-cycle:${slotKey}`,
  };
}

/** Kinds no longer sent. The daily risk review notice was replaced by Think Tank Cycle Reports on 2026-12-16; stored rows stay but are not shown. */
export const RETIRED_NOTIFICATION_KINDS: readonly string[] = ["risk_review"];

/** Admin-only notices: market updates and links into the admin risk settings screen. */
export function isAdminOnlyNotification(item: { readonly kind: string; readonly link: string | null }): boolean {
  return item.kind === "market_conditions" || /^\/(admin\/)?risk-review/.test(item.link ?? "");
}

/** Drops retired kinds for everyone and hides admin-only notices from everyone except admin and super_admin. */
export function filterVisibleNotifications<T extends { readonly kind: string; readonly link: string | null }>(
  items: readonly T[],
  role: StaffRole | null,
): T[] {
  const current = items.filter((item) => !RETIRED_NOTIFICATION_KINDS.includes(item.kind));
  return canAccessDailyRiskReview(role) ? current : current.filter((item) => !isAdminOnlyNotification(item));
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
