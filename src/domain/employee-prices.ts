import type { OpenPositionView } from "@/lib/positions.functions";
import { unrealisedUsd, shortUnrealisedUsd } from "./exits";
import { DEFAULT_TAKER_RATE } from "./fees";

export function krakenStreamPair(pair: string): string | null {
  if (!/^[A-Z0-9]+\/[A-Z0-9]+$/.test(pair)) return null;
  return pair.replace(/^XBT\//, "BTC/").replace(/\/XBT$/, "/BTC");
}

export function applyEmployeePrices(rows: readonly OpenPositionView[], bids: ReadonlyMap<string, number>): OpenPositionView[] {
  return rows.map((p) => {
    const symbol = krakenStreamPair(p.pair);
    const bid = symbol ? bids.get(symbol) : undefined;
    if (p.venue !== "kraken" || p.mode !== "live" || p.status !== "open" || bid === undefined || !Number.isFinite(bid) || bid <= 0) return p;
    return { ...p, mark: bid, unrealisedUsd: p.entry === null ? null : (p.side === "short" ? shortUnrealisedUsd : unrealisedUsd)(p as OpenPositionView & { entry: number }, bid, DEFAULT_TAKER_RATE) };
  });
}