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
  | { kind: "market_conditions" };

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
  }
}

/** Unread counts per severity, in display order, only levels with unread items. */
export function unreadBadges(rows: readonly { severity: Severity; read: boolean }[]): { severity: Severity; count: number }[] {
  return SEVERITY_ORDER.map((severity) => ({ severity, count: rows.filter((r) => !r.read && r.severity === severity).length })).filter((b) => b.count > 0);
}

/** Where the orange market-alert mark sits: upper right, on the rim. Degrees clockwise from 12 o'clock. */
export const MARKET_ALERT_DEGREES = 45;

/**
 * Degrees clockwise from 12 o'clock for each numbered badge, center on the
 * circle's edge. When the market alert is showing, badges stay clear of it.
 */
export function badgeAnchors(count: number, reserveMarketAlert: boolean): number[] {
  if (count <= 0) return [];
  if (!reserveMarketAlert) {
    const step = 360 / count;
    return Array.from({ length: count }, (_, i) => Math.round(step * i * 10) / 10);
  }
  const gap = 110;
  const start = (MARKET_ALERT_DEGREES + gap / 2) % 360;
  const span = 360 - gap;
  if (count === 1) return [Math.round((start + span / 2) % 360 * 10) / 10];
  return Array.from({ length: count }, (_, i) => Math.round(((start + (span * i) / (count - 1)) % 360) * 10) / 10);
}
