import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { StrategyRule } from "@/domain/strategy";
import { assetOf, venueMinimumShortfall } from "@/domain/rule-check";
import { krakenMinimums } from "@/lib/kraken.functions";

/**
 * Lists every rule whose stake Kraken would refuse as below its minimum order
 * at today's price. The desk writes the same line to the rule checks, so a
 * stake that cannot trade is visible on the card and on the run record.
 */
export function StakeMinimumNotice({ rules }: { rules: readonly StrategyRule[] }) {
  const read = useServerFn(krakenMinimums);
  const assets = [...new Set(rules.map((r) => assetOf(r.asset)))];
  const q = useQuery({
    queryKey: ["kraken-minimums", assets.join(",")],
    queryFn: () => read({ data: { assets } }),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!q.data) return null;
  const lines: string[] = [];
  for (const r of rules) {
    const m = q.data.find((x) => x.asset === assetOf(r.asset));
    if (!m) continue;
    const s = venueMinimumShortfall({ venueName: "Kraken", pair: m.pair, stakeUsd: r.max_stake_usd, minOrderUsd: m.minOrderUsd });
    if (s) lines.push(`${s} (rule stake $${r.max_stake_usd})`);
  }
  const unknown = q.data.filter((m) => m.minOrderUsd === null).map((m) => m.pair);
  if (lines.length === 0 && unknown.length === 0) return null;
  return (
    <div role="status" className="mt-2 border-2 border-line bg-amber p-2 font-mono text-[11px]">
      {lines.map((l) => (
        <p key={l}>{l}. Kraken refuses this order, so this rule places nothing until the stake is raised.</p>
      ))}
      {unknown.length > 0 && <p>Kraken minimum order unknown for {unknown.join(", ")}: the price could not be read.</p>}
    </div>
  );
}
