import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { adminPersonaGrowth } from "@/lib/persona-benchmark.functions";

/** Super admin only. Four windows together. No pass mark and no score. */
export function PersonaGrowthPanel() {
  const read = useServerFn(adminPersonaGrowth);
  const q = useQuery({ queryKey: ["admin-persona-growth"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading the growth chart.</p>;
  if (q.isError) return <p className="font-mono text-xs">The growth chart could not be read.</p>;
  const chart = q.data;
  if (!chart) return null;
  return (
    <section>
      <h2 className="text-xl">Persona growth</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Super admin only. A1 through A9 across 7 days, 30 days, 6 months, and 1 year, shown together.
        A cell counts evidence from closed trades and cycle verdicts. No pass mark, weight, or score is
        set. This chart is separate from the promotion benchmark. Trade counting is unchanged.
      </p>
      <div className="mt-4 grid gap-3 md:grid-cols-4">
        {chart.windows.map((window) => (
          <article key={window.id} className="border-2 border-line bg-bg-raised p-3">
            <h3 className="text-lg">{window.label}</h3>
            <ul className="mt-2 space-y-1 font-mono text-[11px]">
              {window.axes.map((axis) => (
                <li key={axis.id}>
                  {axis.id} {axis.title}: {axis.evidenceCount === 0 ? "no score" : `${axis.evidenceCount} evidence`}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
