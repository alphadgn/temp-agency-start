import type { AgentCard, CardTrade } from "./agent-card";
import type { EmploymentEvent } from "./events";
import type { OpenPositionView } from "@/lib/positions.functions";
import { sumPnl } from "./live-marks";

export interface EmployeePosition {
  id: string;
  proposalId: string | null;
  tempId: number;
  venue: string;
  pair: string;
  asset: string;
  status: string;
  side: string;
  openedQty: number;
  remainingQty: number;
  entry: number | null;
  stop: number | null;
  target: number | null;
  realisedUsd: number;
  protectiveOrder: boolean;
  openedAt: string | null;
  closedAt: string | null;
  note: string | null;
}

/** Legacy text is display-only fallback; never infer an exchange from a price feed. */
export function tradeIdentity(market: string, venue?: string | null) {
  const named = /\bon\s+(Kraken|Robinhood|Kalshi|Polymarket)\b/i.exec(market)?.[1];
  const pair = /^(?:Buy|Sell|Long|Short)\s+(\S+)/i.exec(market)?.[1] ?? market;
  return { venue: venue ?? named?.toLowerCase() ?? null, asset: pair.split("/")[0] ?? pair, pair };
}

export interface EmployeeTrade extends CardTrade {
  venue: string | null;
  asset: string;
  pair: string;
  side: string;
  position: EmployeePosition | null;
  live: OpenPositionView | null;
  entryPrice: number | null;
  lastPrice: number | null;
}

export function employeeTrades(card: AgentCard, positions: readonly EmployeePosition[], marks: readonly OpenPositionView[], events: readonly EmploymentEvent[]) {
  const mine = positions.filter((p) => p.tempId === card.tempId);
  const ids = new Set(mine.flatMap((p) => [p.id, ...(p.proposalId ? [p.proposalId] : [])]));
  const legacy = (t: CardTrade): EmployeeTrade => {
    const event = [...events].reverse().find((e) => e.type === "financial_result" && e.positionId === t.id && e.tempId === card.tempId);
    const identity = tradeIdentity(t.market, event?.type === "financial_result" ? event.venue : null);
    return { ...t, ...identity, side: "buy", position: null, live: null,
      entryPrice: event?.type === "financial_result" ? event.costCents / 100 : null,
      lastPrice: event?.type === "financial_result" && event.markCents !== null ? event.markCents / 100 : null,
    };
  };
  const fromPosition = (p: EmployeePosition): EmployeeTrade => {
    const live = marks.find((m) => m.id === p.id && m.mode === "live") ?? null;
    const closedEvent = p.status === "closed" ? [...events].reverse().find((e) => e.tempId === card.tempId && e.type === "financial_result" && e.mode !== "paper" && e.settled && (e.positionId === p.id || e.positionId === p.proposalId)) : null;
    return {
      id: p.id, market: p.pair, pair: p.pair, asset: p.asset || tradeIdentity(p.pair).asset,
      venue: p.venue, side: p.side, size: p.status === "closed" ? p.openedQty : p.remainingQty,
      pnlUsd: p.status === "closed" ? p.realisedUsd : live?.unrealisedUsd ?? null,
      lotDecimals: live?.lotDecimals ?? null, position: p, live, entryPrice: p.entry,
      lastPrice: p.status === "closed" ? (closedEvent?.type === "financial_result" && closedEvent.markCents !== null ? closedEvent.markCents / 100 : null) : live?.mark ?? null,
    };
  };
  const active = [...mine.filter((p) => p.status === "open").map(fromPosition), ...card.active.filter((t) => !ids.has(t.id)).map(legacy)];
  const history = [...mine.filter((p) => p.status === "closed").map(fromPosition), ...card.history.filter((t) => !ids.has(t.id)).map(legacy)];
  const deployedUsd = active.reduce((sum, t) => sum + (t.position ? (t.position.entry ?? 0) * t.size : 0), 0);
  return { ...card, active, history, openPnlUsd: sumPnl(active), deployedUsd: mine.length ? deployedUsd : card.deployedUsd };
}