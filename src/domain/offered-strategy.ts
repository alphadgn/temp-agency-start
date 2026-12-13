/**
 * A Chief pass is offered at once as a paper file and a current live
 * presentation. The presentation is research data. It is never armed and
 * it never places, approves, or cancels an order.
 */

export type PresentationDisposition = "current" | "archive" | "historical";

export interface OfferedPresentation {
  readonly findingKey: string;
  readonly title: string;
  readonly timeframeMinutes: number;
  readonly bellAt: string;
  readonly offeredAt: string;
  readonly disposition: PresentationDisposition;
  readonly archivedAt: string | null;
  readonly ageMs: number;
  readonly armed: false;
  readonly placesOrders: false;
  readonly paperFiled: true;
  readonly livePresentation: true;
}

export function presentationDisposition(input: {
  readonly offeredAtMs: number;
  readonly timeframeMinutes: number;
  readonly nowMs: number;
  readonly newerOffered: boolean;
}): PresentationDisposition {
  const windowMs = Math.max(0, input.timeframeMinutes) * 60_000;
  if (input.nowMs > input.offeredAtMs + windowMs) return "historical";
  if (input.newerOffered) return "archive";
  return "current";
}

export function offerPresentation(input: {
  readonly findingKey: string;
  readonly title: string;
  readonly timeframeMinutes: number;
  readonly bellAt: string;
  readonly offeredAt: string;
  readonly nowMs: number;
}): OfferedPresentation {
  const offeredAtMs = Date.parse(input.offeredAt);
  const disposition = presentationDisposition({
    offeredAtMs,
    timeframeMinutes: input.timeframeMinutes,
    nowMs: input.nowMs,
    newerOffered: false,
  });
  return {
    findingKey: input.findingKey,
    title: input.title,
    timeframeMinutes: input.timeframeMinutes,
    bellAt: input.bellAt,
    offeredAt: input.offeredAt,
    disposition,
    archivedAt: null,
    ageMs: Math.max(0, input.nowMs - offeredAtMs),
    armed: false,
    placesOrders: false,
    paperFiled: true,
    livePresentation: true,
  };
}

/** The incoming offer becomes current. The previous current row leaves the front view. */
export function rollPresentations(
  existing: readonly OfferedPresentation[],
  incoming: OfferedPresentation,
  nowMs: number,
): OfferedPresentation[] {
  const rolled = existing.map((row) => {
    const disposition = presentationDisposition({
      offeredAtMs: Date.parse(row.offeredAt),
      timeframeMinutes: row.timeframeMinutes,
      nowMs,
      newerOffered: row.disposition === "current" && row.timeframeMinutes === incoming.timeframeMinutes,
    });
    return {
      ...row,
      disposition,
      archivedAt: disposition === "current" ? null : row.archivedAt ?? new Date(nowMs).toISOString(),
      ageMs: Math.max(0, nowMs - Date.parse(row.offeredAt)),
      armed: false as const,
      placesOrders: false as const,
    };
  });
  return [...rolled, incoming];
}

export function currentPresentations(rows: readonly OfferedPresentation[]): OfferedPresentation[] {
  return rows.filter((row) => row.disposition === "current");
}

export function ageLabel(ageMs: number): string {
  const minutes = Math.max(0, Math.floor(ageMs / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours <= 0) return `${rest}m`;
  return `${hours}h ${rest}m`;
}
