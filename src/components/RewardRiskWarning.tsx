import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { netRewardRisk } from "@/domain/fees";
import { slippageBps, type StrategyRule } from "@/domain/strategy";
import { holderFeeRate } from "@/lib/kraken.functions";

const pct = (n: number) => `${n.toFixed(2)}%`;

/**
 * Lines for every rule whose take-profit, after the round-trip cost, pays
 * less than its stop costs (net reward:risk below 1:1). Uses the holder's own
 * Kraken fee tier when it was read, otherwise the published estimate, and
 * says which. It only warns: nothing is changed.
 */
export function useRewardRiskLines(rules: readonly StrategyRule[], enabled = true): string[] {
  const read = useServerFn(holderFeeRate);
  const fee = useQuery({ queryKey: ["holder-fee-rate"], queryFn: () => read({ data: undefined }), staleTime: 10 * 60_000, retry: false, enabled });
  if (!enabled || !fee.data) return [];
  const feeRate = fee.data.takerPct / 100;
  const groups = new Map<string, { rules: number[]; line: string }>();
  rules.forEach((r, i) => {
    const rr = netRewardRisk({ takeProfitPct: r.take_profit_pct, stopLossPct: r.stop_loss_pct, trailingStopPct: r.trailing_stop_pct, slippageBps: slippageBps(r), feeRate });
    if (!rr || rr.ratio >= 1) return;
    const stopWord = r.trailing_stop_pct !== null && r.stop_loss_pct !== null ? `stop-loss ${r.stop_loss_pct}% / trailing ${r.trailing_stop_pct}%` : `stop ${Math.max(r.stop_loss_pct ?? 0, r.trailing_stop_pct ?? 0)}%`;
    const line = `take-profit ${r.take_profit_pct}% minus ${pct(rr.roundTripPct)} round-trip cost = ${rr.netRewardPct >= 0 ? "+" : ""}${pct(rr.netRewardPct)}; ${stopWord} plus ${pct(rr.roundTripPct)} = -${pct(rr.netRiskPct)}; net reward:risk ${rr.ratio.toFixed(2)}:1`;
    const g = groups.get(line) ?? { rules: [], line };
    g.rules.push(i + 1);
    groups.set(line, g);
  });
  if (groups.size === 0) return [];
  const source =
    fee.data.source === "kraken_tier"
      ? `your Kraken fee tier: taker ${fee.data.takerPct}% per side${fee.data.makerPct !== null ? `, maker ${fee.data.makerPct}%` : ""} (Kraken TradeVolume${fee.data.readAtIso ? `, read ${new Date(fee.data.readAtIso).toLocaleString()}` : ""})`
      : `the published estimate of ${fee.data.takerPct}% per side (your Kraken fee tier could not be read)`;
  return [...groups.values()].map(
    (g) => `Net reward:risk is below 1:1. Rule${g.rules.length > 1 ? "s" : ""} ${g.rules.join(", ")}: ${g.line}. Round-trip cost is the fee on both sides at ${source}, plus the rule's slippage allowance. A hit target earns less than a hit stop loses. Warning only; nothing was changed.`,
  );
}

export function RewardRiskWarning({ rules }: { rules: readonly StrategyRule[] }) {
  const lines = useRewardRiskLines(rules);
  if (lines.length === 0) return null;
  return (
    <div role="status" className="mt-2 border-2 border-line bg-amber p-2 font-mono text-[11px]">
      {lines.map((l) => (
        <p key={l} className="mt-1">{l}</p>
      ))}
    </div>
  );
}
