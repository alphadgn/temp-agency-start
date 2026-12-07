import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { DEFAULT_ON_FILTER_IDS } from "@/domain/confluence-filters";
import { SIGNALS } from "@/domain/signals";
import { readPublicStructure } from "@/lib/market-conditions.functions";
import { setConfluenceFilters, type StoredStrategy } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";
import { StructureSummary } from "@/components/StructureSummary";

const LABELS = new Map(SIGNALS.map((spec) => [spec.id, spec.label]));

/**
 * Confluence filters for one strategy. Default on for a new strategy.
 * An armed strategy keeps its previous gates until the holder saves this set.
 * Saving writes only the confluence list.
 */
export function ConfluenceFiltersCard({ strategy }: { strategy: StoredStrategy }) {
  const qc = useQueryClient();
  const save = useServerFn(setConfluenceFilters);
  const read = useServerFn(readPublicStructure);
  const asset = strategy.rules[0]?.asset ?? "BTC";
  const structure = useQuery({
    queryKey: ["pair-structure", asset],
    queryFn: () => read({ data: { asset } }),
    staleTime: 60_000,
  });
  const initial = strategy.confluenceFilterIds ?? [];
  const [on, setOn] = useState<string[]>(() => [...initial]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const adopted = strategy.confluenceAdopted === true;
  const persist = async (ids: string[]) => {
    setBusy(true);
    setMsg(null);
    try {
      const result = await save({ data: { id: strategy.id, ids } });
      setMsg(result.ok ? "Saved. Weight only, from the next review. No order was placed." : result.reason);
      if (result.ok) await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
    } catch (error) {
      setMsg(error instanceof Error ? error.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="mt-4 border-2 border-line-soft p-3">
      <summary className="stencil cursor-pointer text-xs">Confluence filters {adopted ? "(saved)" : strategy.armed ? "(not applied to this armed strategy)" : "(on by default)"}</summary>
      <p className="mt-2 text-xs text-ink-muted">
        Each filter adds weight for or against a setup. It never stops a trade on its own. A feed this pair does not have is n/a and is left out of the score.
        {strategy.armed && !adopted ? " This armed strategy keeps its current gates until you confirm the set." : ""}
      </p>
      <ul className="mt-2 space-y-1">
        {DEFAULT_ON_FILTER_IDS.map((id) => (
          <li key={id}>
            <label className="flex min-h-11 items-center gap-2 font-mono text-xs">
              <input
                type="checkbox"
                checked={on.includes(id)}
                onChange={(event) => setOn(event.target.checked ? [...on, id] : on.filter((item) => item !== id))}
              />
              {LABELS.get(id) ?? id}
            </label>
          </li>
        ))}
      </ul>
      <button type="button" disabled={busy} onClick={() => void persist(on)} className="stencil mt-3 min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs">
        {busy ? "Saving…" : strategy.armed && !adopted ? "Confirm confluence set" : "Save confluence filters"}
      </button>
      {msg && <p className="mt-2 font-mono text-xs">{msg}</p>}
      <StructureSummary summary={structure.data?.summary} />
    </details>
  );
}
