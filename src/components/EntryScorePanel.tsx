import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readEntryModels } from "@/lib/entry-model.functions";

const money = (v: number | null) => (v === null ? "n/a" : `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`);

/** Entry score: the walk-forward model's status. Shadow unless it passed the profitability gate. */
export function EntryScorePanel({ kind }: { kind: "spot" | "prediction" }) {
  const read = useServerFn(readEntryModels);
  const q = useQuery({ queryKey: ["entry-models"], queryFn: () => read(), staleTime: 10 * 60_000, retry: false });
  const m = q.data?.find((x) => (kind === "spot" ? x.scope.endsWith("-spot") : !x.scope.endsWith("-spot")));
  if (!m) return null;
  return (
    <section className="panel mt-6 p-4" aria-label="Entry score">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">Entry score</h2>
        <span className={`stencil border-2 border-line px-2 py-0.5 text-[10px] ${m.passes ? "bg-on text-paper" : "bg-sunk"}`}>{m.passes ? "ENFORCED where a threshold is set" : "SHADOW · logged, not enforced"}</span>
      </div>
      <p className="mt-1 text-sm">
        {m.passes
          ? "The model passed the profitability gate out of sample, so a strategy's minimum entry score now blocks entries below it."
          : "The model did not pass the profitability gate out of sample, so the score is recorded on every decision and never blocks an entry."}
      </p>
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs sm:grid-cols-4">
        <dt className="text-ink-muted">Out-of-sample AUC</dt><dd>{m.auc === null ? "n/a" : m.auc.toFixed(3)}</dd>
        <dt className="text-ink-muted">Brier score</dt><dd>{m.brier === null ? "n/a" : m.brier.toFixed(3)}</dd>
        <dt className="text-ink-muted">Kept trades, out of sample</dt><dd>{m.trades ?? "n/a"}</dd>
        <dt className="text-ink-muted">Their net / PF</dt><dd>{money(m.netPnlUsd)} · {m.profitFactor ?? "n/a"}</dd>
      </dl>
      <details className="mt-2 font-mono text-xs">
        <summary className="stencil cursor-pointer text-ink-muted">More</summary>
        <p className="mt-1">{m.label}. Walk-forward: 12 months train, 3 months test; the threshold is chosen on training data only; features use only bars closed before each decision. Trained {new Date(m.computedAt).toLocaleDateString()}.</p>
        {m.topFeatures.length > 0 && <p className="mt-1">Strongest features: {m.topFeatures.join(", ")}.</p>}
        {m.reasons.length > 0 && <p className="mt-1">Gate: {m.reasons.join("; ")}.</p>}
      </details>
    </section>
  );
}
