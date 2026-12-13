/** Pending and ambiguous sends reserve capital until the venue resolves them. */
export const COMMITTED_ENTRY_STATES = ["approved", "placing", "placed", "resting", "unknown"] as const;

interface PositionExposure {
  readonly proposal_id: string | null;
  readonly temp_id: number;
  readonly strategy_id: string | null;
  readonly symbol: string;
  readonly remaining_qty: number;
  readonly entry_price: number | null;
}
interface EntryExposure {
  readonly id: string;
  readonly temp_id: number;
  readonly strategy_id: string | null;
  readonly symbol: string | null;
  readonly pair: string | null;
  readonly state: string;
  readonly size: number;
  readonly filled_size: number;
  readonly limit_cents: number;
}
const asset = (symbol: string) => symbol.toUpperCase().replace(/[-/].*$/, "");
export function committedExposure(
  positions: readonly PositionExposure[], entries: readonly EntryExposure[],
  scope: { proposalId: string | null; tempId: number | null; strategyId: string | null; symbol: string },
) {
  let totalAllocatedExposureUsd = 0, agentExposureUsd = 0, strategyExposureUsd = 0, assetExposureUsd = 0;
  let openPositionsCount = positions.length;
  const represented = new Set(positions.map((p) => p.proposal_id).filter(Boolean));
  const add = (usd: number, tempId: number, strategyId: string | null, symbol: string) => {
    if (!Number.isFinite(usd) || usd < 0) throw new Error("Order exposure is unreadable");
    totalAllocatedExposureUsd += usd;
    if (scope.tempId !== null && tempId === scope.tempId) agentExposureUsd += usd;
    if (scope.strategyId !== null && strategyId === scope.strategyId) strategyExposureUsd += usd;
    if (asset(symbol) === asset(scope.symbol)) assetExposureUsd += usd;
  };
  for (const p of positions) {
    if (p.entry_price === null) throw new Error("Position entry price is unreadable");
    add(Number(p.remaining_qty) * Number(p.entry_price), p.temp_id, p.strategy_id, p.symbol);
  }
  for (const e of entries) {
    if (e.id === scope.proposalId || !(COMMITTED_ENTRY_STATES as readonly string[]).includes(e.state)) continue;
    // A linked open position already carries the filled portion. Otherwise reserve the full order.
    const qty = represented.has(e.id) ? Math.max(0, Number(e.size) - Number(e.filled_size)) : Number(e.size);
    add(qty * Number(e.limit_cents) / 100, e.temp_id, e.strategy_id, e.symbol ?? e.pair ?? "");
    if (!represented.has(e.id)) openPositionsCount += 1;
  }
  return { totalAllocatedExposureUsd, agentExposureUsd, strategyExposureUsd, assetExposureUsd, openPositionsCount };
}
