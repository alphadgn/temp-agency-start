import type { EmploymentEvent, PromotionEarnedEvent, PromotionGrantedEvent } from "@/domain/events";

/**
 * Who signs promotions. The promotion gate (evaluatePromotion) is unchanged;
 * this only decides whether an earned rank is applied now or waits for the
 * holder's countersign.
 */

/** The earned promotion still waiting on the holder, if any. */
export function pendingPromotion(
  tempId: number,
  events: readonly EmploymentEvent[],
): PromotionEarnedEvent | null {
  let pending: PromotionEarnedEvent | null = null;
  for (const e of events) {
    if (e.tempId !== tempId) continue;
    if (e.type === "promotion_earned") pending = e;
    else if (e.type === "promotion_granted" && pending && e.to === pending.to) pending = null;
  }
  return pending;
}

/**
 * Applies the setting to a training step's output: with autoCountersign on, a
 * promotion is granted as before; off, it becomes an earned promotion that
 * leaves rank where it is.
 */
export function signPromotions(
  stepEvents: readonly EmploymentEvent[],
  autoCountersign: boolean,
): { events: EmploymentEvent[]; granted: boolean } {
  if (autoCountersign) {
    return { events: [...stepEvents], granted: stepEvents.some((e) => e.type === "promotion_granted") };
  }
  return {
    events: stepEvents.map((e) =>
      e.type === "promotion_granted"
        ? ({ ...e, type: "promotion_earned" } satisfies PromotionEarnedEvent)
        : e,
    ),
    granted: false,
  };
}

/** The grant written when the holder countersigns (or turns auto-countersign on). */
export function grantFromEarned(earned: PromotionEarnedEvent, at: number, id: string): PromotionGrantedEvent {
  return { id, at, tempId: earned.tempId, type: "promotion_granted", from: earned.from, to: earned.to, evidence: earned.evidence };
}
