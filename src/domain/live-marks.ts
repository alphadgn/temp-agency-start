/**
 * Live marks for open spot positions, in the shape the trade cards need.
 *
 * The record's `financial_result` events carry the mark from the moment of the
 * fill, so a card folded from them alone shows about $0.00 forever. Open
 * Positions marks every position from Kraken public prices each minute; the
 * cards overlay that same mark so both read the same number. Pure.
 */

export interface LiveMark {
  /** The proposal the position came from: the record's `positionId` for that fill. */
  readonly proposalId: string | null;
  readonly tempId: number;
  readonly pair: string;
  readonly mode: string;
  readonly status: string;
  readonly remainingQty: number;
  /** Venue lot precision for the base asset, when known. */
  readonly lotDecimals: number | null;
  /** Dollars after the estimated exit fee. Null when there is no price. */
  readonly unrealisedUsd: number | null;
}

export interface MarkedTrade {
  readonly id: string;
  readonly market: string;
  readonly size: number;
  readonly pnlUsd: number | null;
  readonly lotDecimals?: number | null;
}

/** Live, open marks indexed by the record's position id. Paper never marks a live card. */
export function liveMarkIndex(marks: readonly LiveMark[]): Map<string, LiveMark> {
  const out = new Map<string, LiveMark>();
  for (const m of marks) {
    if (m.mode !== "live" || m.status !== "open" || m.proposalId === null) continue;
    out.set(m.proposalId, m);
  }
  return out;
}

/** Replace each open trade's size and P&L with the live mark when one exists. */
export function overlayLiveMarks<T extends MarkedTrade>(
  trades: readonly T[],
  index: ReadonlyMap<string, LiveMark>,
): T[] {
  return trades.map((t) => {
    const m = index.get(t.id);
    if (!m) return t;
    return { ...t, market: m.pair, size: m.remainingQty, pnlUsd: m.unrealisedUsd, lotDecimals: m.lotDecimals };
  });
}

/** Sum of the trades' P&L; null as soon as one has no price (never valued at 0). */
export function sumPnl(trades: readonly { readonly pnlUsd: number | null }[]): number | null {
  let s = 0;
  for (const t of trades) {
    if (t.pnlUsd === null) return null;
    s += t.pnlUsd;
  }
  return s;
}

/**
 * A quantity at the venue's lot precision, trailing zeros trimmed:
 * 0.00007082 stays 0.00007082, never "0". Unknown precision uses 8 places.
 */
export function formatQty(v: number, lotDecimals?: number | null): string {
  if (!Number.isFinite(v)) return "unknown";
  const d = lotDecimals === null || lotDecimals === undefined ? 8 : Math.max(0, Math.min(12, Math.floor(lotDecimals)));
  const fixed = v.toFixed(d);
  const trimmed = fixed.includes(".") ? fixed.replace(/0+$/, "").replace(/\.$/, "") : fixed;
  const [int, frac] = trimmed.split(".");
  const intPart = Number(int).toLocaleString("en-US");
  const sign = int?.startsWith("-") && !intPart.startsWith("-") ? "-" : "";
  return frac ? `${sign}${intPart}.${frac}` : intPart;
}

/**
 * A track-record book with its open trades marked live: each matched trade
 * takes the live size and P&L, and Open P&L is re-summed (null if any open
 * trade has no price). Books with no matched trade are returned unchanged.
 */
export function overlayPnlBook<
  B extends {
    readonly open: readonly { readonly positionId: string; readonly market: string; readonly shares: number; readonly pnlUsd: number | null }[];
    readonly unrealisedUsd: number | null;
  },
>(book: B, index: ReadonlyMap<string, LiveMark>): B {
  if (!book.open.some((t) => index.has(t.positionId))) return book;
  const open = book.open.map((t) => {
    const m = index.get(t.positionId);
    return m ? { ...t, market: m.pair, shares: m.remainingQty, pnlUsd: m.unrealisedUsd, lotDecimals: m.lotDecimals } : t;
  });
  return { ...book, open, unrealisedUsd: sumPnl(open) };
}
