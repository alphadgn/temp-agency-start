/**
 * Senior-trader flag log. Pure status rules. A flag never pauses a strategy,
 * never places an order, and is not shown to holders.
 */

export const FLAG_STATUSES = [
  "open",
  "sent_to_researcher",
  "revised",
  "passed",
  "failed_recheck",
  "retired",
] as const;

export type FlagStatus = (typeof FLAG_STATUSES)[number];

export const FLAG_SEVERITIES = ["low", "medium", "high"] as const;
export type FlagSeverity = (typeof FLAG_SEVERITIES)[number];

export function isFlagStatus(v: string): v is FlagStatus {
  return (FLAG_STATUSES as readonly string[]).includes(v);
}

/**
 * One step of the flag workflow. The second failed re-check retires the
 * variant. Anything else returns null and the row is left unchanged.
 */
export function nextFlagStatus(
  current: FlagStatus,
  recheckFails: number,
  to: FlagStatus,
): { status: FlagStatus; recheckFails: number } | null {
  const fails = Math.max(0, Math.floor(recheckFails));
  if (to === "retired") return { status: "retired", recheckFails: fails };
  if (current === "open" && to === "sent_to_researcher") return { status: to, recheckFails: fails };
  if (current === "sent_to_researcher" && to === "revised") return { status: to, recheckFails: fails };
  if (current === "revised" && to === "passed") return { status: to, recheckFails: fails };
  if (current === "revised" && to === "failed_recheck") {
    const next = fails + 1;
    return next >= 2 ? { status: "retired", recheckFails: next } : { status: "failed_recheck", recheckFails: next };
  }
  if (current === "failed_recheck" && to === "sent_to_researcher" && fails < 2) {
    return { status: to, recheckFails: fails };
  }
  return null;
}
