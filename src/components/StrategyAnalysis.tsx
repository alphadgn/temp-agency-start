import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { defaultAnalysisFilters } from "@/domain/analysis-filters";
import { SIGNALS } from "@/domain/signals";
import { PairAnalysisSummary } from "@/components/PairAnalysisSummary";
import { readPairAnalysis } from "@/lib/analysis.functions";
import { setAnalysisFilters } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";

/**
 * Strategy-card summary. Confluence filters never change the blocking
 * signal_filters and never place an order. An existing strategy stays as it
 * is until the holder confirms.
 */
export function StrategyAnalysis({
  strategyId,
  asset,
  filters,
}: {
  strategyId: string;
  asset: string | null;
  filters: Readonly<Record<string, boolean>> | null;
}) {
  const qc = useQueryClient();
  const read = useServerFn(readPairAnalysis);
  const save = useServerFn(setAnalysisFilters);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const summary = useQuery({
    queryKey: ["pair-analysis", asset],
    queryFn: () => read({ data: { asset: asset! } }),
    enabled: Boolean(asset),
    staleTime: 60_000,
  });

  async function write(next: Record<string, boolean>, confirm: boolean) {
    setBusy(true);
    setNote(null);
    const result = await save({ data: { id: strategyId, filters: next, confirm } });
    setBusy(false);
    if (!result.ok) {
      setNote(result.reason);
      return;
    }
    await qc.invalidateQueries({ queryKey: STRATEGIES_KEY });
  }

  return (
    <div className="mt-3">
      {summary.data?.analysis ? <PairAnalysisSummary analysis={summary.data.analysis} /> : (
        <p className="font-mono text-[11px] text-ink-muted">
          {asset ? "No Think Tank pair summary stored for this coin yet." : "This strategy has no coin, so the pair summary is n/a."}
        </p>
      )}
      <div className="mt-2 border-2 border-line p-2">
        <p className="stencil text-xs">Confluence filters</p>
        <p className="mt-1 text-xs">
          On by default for a new strategy. Each one adds weight and does not block a trade. A feed with no data for the pair is n/a.
        </p>
        {filters === null ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => void write(defaultAnalysisFilters(), true)}
            className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs disabled:opacity-50"
          >
            {busy ? "Saving..." : "Apply the default confluence set"}
          </button>
        ) : (
          <ul className="mt-2 grid gap-1 sm:grid-cols-2">
            {SIGNALS.map((spec) => (
              <li key={spec.id}>
                <label className="flex min-h-11 items-center gap-2 font-mono text-[11px]">
                  <input
                    type="checkbox"
                    checked={filters[spec.id] !== false}
                    disabled={busy}
                    onChange={(event) => void write({ ...filters, [spec.id]: event.target.checked }, false)}
                  />
                  {spec.label}
                </label>
              </li>
            ))}
          </ul>
        )}
        {note && <p className="mt-2 font-mono text-[11px]">{note}</p>}
      </div>
    </div>
  );
}
