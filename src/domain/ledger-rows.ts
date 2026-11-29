import type { EmploymentEvent } from "@/domain/events";

/**
 * Turn raw employment_events rows into ledger events the pages can render.
 * Pure. The table also holds rows that are not employment events in this
 * shape (venue `fill` rows keep their TEMP and type in columns, not in the
 * payload). Handing those to a page as events crashed it, so anything
 * without a known type, a numeric TEMP id, a time and an id is left out
 * here, once, for every page that reads the record.
 */

export const LEDGER_EVENT_TYPES: readonly EmploymentEvent["type"][] = [
  "hired",
  "assignment_changed",
  "clock_in",
  "clock_out",
  "work_unit",
  "decision",
  "assignment_given",
  "assignment_sealed",
  "promotion_granted",
  "promotion_earned",
  "adjudication",
  "signature",
  "desk_run",
  "intel_published",
  "intel_cited",
  "financial_result",
  "proposed",
  "approved",
  "rejected",
  "expired",
  "stale_price",
  "cap_refused",
  "suppressed_duplicate",
  "concentration_skipped",
  "resting",
  "filled",
  "placing",
  "placed",
  "failed",
  "cancelled",
  "unknown",
  "position_updated",
  "strategy_updated",
  "trading_state",
  "governance",
];

const KNOWN = new Set<string>(LEDGER_EVENT_TYPES);

/** Row types the browser ledger never reads (they are not payload-shaped events). */
export const NON_LEDGER_ROW_TYPES = ["fill"] as const;

export function toLedgerEvent(payload: unknown): EmploymentEvent | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const p = payload as Record<string, unknown>;
  if (typeof p["type"] !== "string" || !KNOWN.has(p["type"])) return null;
  if (typeof p["tempId"] !== "number" || !Number.isFinite(p["tempId"])) return null;
  if (typeof p["at"] !== "number" || !Number.isFinite(p["at"])) return null;
  if (typeof p["id"] !== "string" || p["id"].length === 0) return null;
  return p as unknown as EmploymentEvent;
}

export function toLedgerEvents(rows: readonly { payload: unknown }[]): EmploymentEvent[] {
  const out: EmploymentEvent[] = [];
  for (const r of rows) {
    const e = toLedgerEvent(r.payload);
    if (e) out.push(e);
  }
  return out;
}
