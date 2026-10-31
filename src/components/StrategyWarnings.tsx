import type { StrategyRule } from "@/domain/strategy";
import { useStakeMinimumLines } from "@/components/StakeMinimumNotice";
import { useRewardRiskLines } from "@/components/RewardRiskWarning";

/** Every warning a strategy has, as one expandable line: "2 warnings". Nothing is hidden, only folded. */
export function StrategyWarnings({ rules, kraken, rewardRisk, extra = [] }: { rules: readonly StrategyRule[]; kraken: boolean; rewardRisk: boolean; extra?: readonly string[] }) {
  const stake = useStakeMinimumLines(rules, kraken);
  const rr = useRewardRiskLines(rules, rewardRisk);
  const all = [...stake, ...rr, ...extra];
  if (all.length === 0) return null;
  return (
    <details className="mt-2 border-2 border-line bg-amber p-2 font-mono text-[11px]">
      <summary className="cursor-pointer font-bold" role="status">
        {all.length} warning{all.length === 1 ? "" : "s"}
      </summary>
      <ul className="mt-1 list-disc pl-5">
        {all.map((l) => (
          <li key={l} className="mt-1">{l}</li>
        ))}
      </ul>
    </details>
  );
}
