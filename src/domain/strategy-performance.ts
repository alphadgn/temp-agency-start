import { canonicalPair } from "./kraken";
import type { FillPayload } from "./fills";

/**
 * Splits the holder's own fills by the strategy that opened the position,
 * so the owner chart can draw one line per strategy. Pure.
 *
 * A buy is attributed through its order id (the proposal that placed it).
 * Any fill without a known order (a stop that sold at the venue, a late
 * record) is attributed to the position it belongs to: same pair and mode,
 * opened before the fill and closed after it (5-minute tolerance). A fill
 * nothing matches is kept on an "Unattributed" line, never dropped.
 */

export interface PositionRef {
  readonly strategyId: string | null;
  readonly pair: string;
  readonly mode: string;
  readonly openedAtMs: number | null;
  readonly closedAtMs: number | null;
}

export const UNATTRIBUTED = "unattributed";
const TOL_MS = 5 * 60_000;

const pairOf = (symbol: string) => canonicalPair(symbol)?.id ?? symbol.toUpperCase();

export function attributeFills(
  fills: readonly FillPayload[],
  strategyByOrder: ReadonlyMap<string, string>,
  positions: readonly PositionRef[],
): Map<string, FillPayload[]> {
  const out = new Map<string, FillPayload[]>();
  for (const f of fills) {
    let sid = strategyByOrder.get(f.orderId) ?? null;
    if (!sid) {
      const t = Date.parse(f.filledAt);
      const p = pairOf(f.symbol);
      const match = positions.find(
        (x) =>
          x.strategyId !== null &&
          x.mode === f.mode &&
          pairOf(x.pair) === p &&
          x.openedAtMs !== null &&
          x.openedAtMs <= t + TOL_MS &&
          (x.closedAtMs === null || x.closedAtMs >= t - TOL_MS),
      );
      sid = match?.strategyId ?? null;
    }
    const key = sid ?? UNATTRIBUTED;
    const list = out.get(key) ?? [];
    list.push(f);
    out.set(key, list);
  }
  return out;
}

/**
 * A strategy's native colour (CSS value): its venue's colour for venue
 * strategies (Kraken purple, Robinhood yellow, Kalshi green), its own colour
 * for the standalone kinds, neutral ink for User data. A kind added later
 * gets a colour from the spare palette, chosen from its name so it is stable.
 */
const KIND_COLOUR: Record<string, string> = {
  pullback: "var(--strat-pullback)",
  short: "var(--strat-short)",
  hedge_point: "var(--strat-hedge)",
  perps: "var(--venue-kalshi)",
  event_edge: "var(--venue-kalshi)",
};
const SPARE = ["var(--strat-spare-1)", "var(--strat-spare-2)", "var(--strat-spare-3)"];

export function strategyColour(s: { kind: string; source: string | null; venue: string | null }): string {
  if (KIND_COLOUR[s.kind]) return KIND_COLOUR[s.kind]!;
  if (s.kind === "reentry") {
    if (s.source && s.source !== "house") return "var(--fg)";
    return s.venue === "robinhood" ? "var(--venue-robinhood)" : "var(--venue-kraken)";
  }
  let h = 0;
  for (const c of s.kind) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return SPARE[h % SPARE.length]!;
}
