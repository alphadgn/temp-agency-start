/**
 * The account records the safety gate reads before an order. A record that
 * could not be read is unknown, not empty: the gate refuses instead of
 * treating a failed read as "no open positions" or "no losses today".
 */
export interface GateReadErrors {
  readonly profile: unknown;
  readonly wallet: unknown;
  readonly armedStrategy: unknown;
  readonly openPositions: unknown;
  readonly todayProposals: unknown;
  readonly todayClosedPositions: unknown;
}

const LABELS: Record<keyof GateReadErrors, string> = {
  profile: "live setting",
  wallet: "linked wallet",
  armedStrategy: "armed strategy",
  openPositions: "open positions",
  todayProposals: "today's orders",
  todayClosedPositions: "today's closed positions",
};

export function gateReadFailures(errors: GateReadErrors): string[] {
  return (Object.keys(LABELS) as (keyof GateReadErrors)[]).filter((key) => Boolean(errors[key])).map((key) => LABELS[key]);
}

/** Pre-flight result once record reads are taken into account. Fails closed. */
export function preflightWithReads(
  failures: readonly string[],
  preflightOk: boolean,
  preflightDetail: string,
): { ok: boolean; detail: string } {
  if (failures.length === 0) return { ok: preflightOk, detail: preflightDetail };
  return {
    ok: false,
    detail: `Account records could not be read (${failures.join(", ")}). Exposure and losses are unknown, so no order was sent.`,
  };
}

/** A capped read is incomplete, not a complete account with less exposure. */
export function completeGateReadError(result: { error: unknown; data: readonly unknown[] | null; count: number | null }): unknown {
  if (result.error) return result.error;
  if (result.count === null || result.count > (result.data?.length ?? 0)) return new Error("Account risk read is incomplete");
  return null;
}
