import { canonicalPair } from "./kraken";
import type { FillPayload } from "./fills";
import { VENUE_LINE_COLOUR, chartVenueOf } from "./chart-colours";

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
 * A strategy's line colour: always its venue's colour (`chartVenueOf` +
 * `VENUE_LINE_COLOUR`): Kraken purple, Robinhood yellow, Kalshi green, User
 * data grey for holder-made strategies. Strategies sharing a venue are told
 * apart by dash and shade (`venueLineStyles`), never by another colour.
 */
export function strategyColour(s: { kind: string; source: string | null; venue: string | null }): string {
  return VENUE_LINE_COLOUR[chartVenueOf(s)];
}
