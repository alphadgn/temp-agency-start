/**
 * Venue fills and realised P&L. Pure.
 *
 * A fill is what the venue reported: price x volume and the fee it charged,
 * never the order we intended. Realised P&L is FIFO against the same TEMP's
 * open lots on the same venue and symbol, after fees on both legs.
 */

export interface FillPayload {
  readonly mode: "paper" | "live";
  readonly venue: string;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly size: number;
  readonly price: number;
  readonly notionalUsd: number;
  readonly feeUsd: number;
  readonly orderId: string;
  readonly tradeId: string;
  readonly filledAt: string;
  /** Present only on a closing (sell) fill. */
  readonly realisedUsd?: number;
}

export interface Lot {
  size: number;
  /** USD cost per unit including the buy fee. */
  unitCostUsd: number;
}

export type LotBook = Map<string, Lot[]>;

const lotKey = (venue: string, symbol: string) => `${venue}:${symbol}`;

/** Apply one fill to the lot book. Returns realised USD for a sell, else null. */
export function applyFill(
  book: LotBook,
  f: Pick<FillPayload, "venue" | "symbol" | "side" | "size" | "notionalUsd" | "feeUsd">,
): number | null {
  const k = lotKey(f.venue, f.symbol);
  const lots = book.get(k) ?? [];
  if (!(f.size > 0)) return f.side === "sell" ? 0 : null;
  if (f.side === "buy") {
    lots.push({ size: f.size, unitCostUsd: (f.notionalUsd + f.feeUsd) / f.size });
    book.set(k, lots);
    return null;
  }
  // Sell: proceeds net of fee, matched FIFO. Units with no recorded lot are
  // matched at zero cost basis would be a guess, so they are left out.
  const unitProceeds = (f.notionalUsd - f.feeUsd) / f.size;
  let remaining = f.size;
  let realised = 0;
  while (remaining > 1e-12 && lots.length > 0) {
    const lot = lots[0]!;
    const take = Math.min(lot.size, remaining);
    realised += take * (unitProceeds - lot.unitCostUsd);
    lot.size -= take;
    remaining -= take;
    if (lot.size <= 1e-12) lots.shift();
  }
  book.set(k, lots);
  return realised;
}

/** Drop duplicate trade ids, keep first seen, order by fill time. */
export function dedupeFills<T extends Pick<FillPayload, "venue" | "tradeId" | "filledAt">>(fills: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const f of fills) {
    const k = `${f.venue}:${f.tradeId}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(f);
  }
  return out.sort((a, b) => Date.parse(a.filledAt) - Date.parse(b.filledAt));
}

/** Sum partial fills of one order into executed size, notional and fee. */
export function sumPartials(fills: readonly Pick<FillPayload, "size" | "notionalUsd" | "feeUsd">[]) {
  let size = 0;
  let notionalUsd = 0;
  let feeUsd = 0;
  for (const f of fills) {
    size += f.size;
    notionalUsd += f.notionalUsd;
    feeUsd += f.feeUsd;
  }
  return { size, notionalUsd, feeUsd, avgPrice: size > 0 ? notionalUsd / size : null };
}

export function parseFillPayload(p: Record<string, unknown>): FillPayload | null {
  const size = Number(p["size"]);
  const price = Number(p["price"]);
  const notionalUsd = Number(p["notionalUsd"]);
  const feeUsd = Number(p["feeUsd"] ?? 0);
  const side = p["side"];
  if (!Number.isFinite(size) || !Number.isFinite(price) || !Number.isFinite(notionalUsd)) return null;
  if (side !== "buy" && side !== "sell") return null;
  const r = p["realisedUsd"];
  return {
    mode: p["mode"] === "paper" ? "paper" : "live",
    venue: String(p["venue"] ?? ""),
    symbol: String(p["symbol"] ?? ""),
    side,
    size,
    price,
    notionalUsd,
    feeUsd: Number.isFinite(feeUsd) ? feeUsd : 0,
    orderId: String(p["orderId"] ?? ""),
    tradeId: String(p["tradeId"] ?? ""),
    filledAt: String(p["filledAt"] ?? ""),
    ...(r == null || !Number.isFinite(Number(r)) ? {} : { realisedUsd: Number(r) }),
  };
}

export function formatUsd(v: number): string {
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return v < 0 ? `\u2212$${s}` : `$${s}`;
}
