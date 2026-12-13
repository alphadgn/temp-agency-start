import { canonicalPair } from "./kraken";
/** Match immutable app references only; never guess from price, quantity or newest order. */
export function recoverKrakenOrderId(
  proposal: { userref: number | null; pair: string | null },
  orders: readonly { id: string; userref: number | null; pair: string; side: string }[],
  otherReferences: readonly (number | null)[],
): string | null {
  if (!proposal.userref || !proposal.pair || otherReferences.includes(proposal.userref)) return null;
  const pair = canonicalPair(proposal.pair)?.id;
  if (!pair) return null;
  const ids = new Set(orders.filter((o) => o.side === "buy" && o.userref === proposal.userref && canonicalPair(o.pair)?.id === pair).map((o) => o.id));
  return ids.size === 1 ? [...ids][0] ?? null : null;
}
export function recoverRobinhoodOrderId(
  proposal: { id: string; symbol: string | null },
  orders: readonly { id: string; clientOrderId: string | null; symbol: string; side: string }[],
): string | null {
  if (!proposal.symbol) return null;
  const ids = new Set(orders.filter((o) => o.clientOrderId === proposal.id && o.side === "buy" && o.symbol.toUpperCase() === proposal.symbol?.toUpperCase()).map((o) => o.id));
  return ids.size === 1 ? [...ids][0] ?? null : null;
}
