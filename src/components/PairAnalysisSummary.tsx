import type { PairAnalysis } from "@/domain/review-suite";

const STATE: Record<string, string> = { pass: "pass", fail: "fail", na: "n/a" };

function money(value: number | null): string {
  return value === null ? "n/a" : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/**
 * Per-pair Think Tank summary. Every row is confluence. Nothing here is an order.
 */
export function PairAnalysisSummary({ analysis }: { analysis: PairAnalysis }) {
  const gap = (label: string, level: { low: number; high: number } | null) =>
    level ? `${label} ${money(level.low)}–${money(level.high)}` : `${label} none`;
  return (
    <div className="mt-3 border-t-2 border-line pt-2">
      <p className="stencil text-xs font-bold">
        Market structure · confluence {analysis.confluenceScore}/{analysis.confluenceOf || 0}
      </p>
      <p className="mt-1 text-xs">{analysis.cme.detail}</p>
      {analysis.cme.applies && (
        <p className="mt-1 font-mono text-[11px]">
          {gap("CME above", analysis.cme.nearest.above)} · {gap("inside", analysis.cme.nearest.inside)} · {gap("below", analysis.cme.nearest.below)}
        </p>
      )}
      <p className="mt-2 font-mono text-[11px]">
        Book {analysis.book.spreadDetail} {analysis.book.thinDetail}
      </p>
      <p className="font-mono text-[11px]">
        Imbalance{" "}
        {analysis.book.imbalance
          .map((row) => `${row.bandPct}% ${row.value === null ? "n/a" : row.value.toFixed(2)}`)
          .join(" · ")}
      </p>
      <p className="font-mono text-[11px]">{analysis.book.walkDetail}</p>
      {analysis.book.rewardRiskAfterWalk !== null && (
        <p className="font-mono text-[11px]">R:R after walk {analysis.book.rewardRiskAfterWalk.toFixed(2)}:1 (not the blocking gate)</p>
      )}
      <p className="font-mono text-[11px]">
        Walls{" "}
        {analysis.book.walls.length
          ? analysis.book.walls.map((wall) => `${wall.side} ${money(wall.price)}`).join(", ")
          : "none persisted"}
        {" · "}spoof {STATE[analysis.book.spoof]}
      </p>
      <p className="mt-2 text-xs">{analysis.liquidations.label}</p>
      <p className="font-mono text-[11px]">
        Cluster above {analysis.liquidations.above ? `${analysis.liquidations.above.side} ${money(analysis.liquidations.above.price)}` : "none"} · below{" "}
        {analysis.liquidations.below ? `${analysis.liquidations.below.side} ${money(analysis.liquidations.below.price)}` : "none"}
      </p>
      <p className="font-mono text-[11px]">
        {analysis.volumeProfile
          ? `POC ${money(analysis.volumeProfile.poc)} · VAH ${money(analysis.volumeProfile.vah)} · VAL ${money(analysis.volumeProfile.val)}`
          : "Volume profile n/a"}
      </p>
      <p className="font-mono text-[11px]">{analysis.cot.detail}</p>
      <ul className="mt-2 flex flex-wrap gap-1">
        {analysis.filters.map((row) => (
          <li key={row.id} className="border border-line px-1.5 py-0.5 font-mono text-[10px]" title={row.detail}>
            {row.label} {STATE[row.state] ?? row.state}
          </li>
        ))}
      </ul>
    </div>
  );
}
