import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { PERSONA_AXES } from "@/domain/persona-benchmarks";
import { adminPersonaBenchmarks } from "@/lib/persona-benchmarks.functions";

/** Super admin only. The server checks the role again. No scores are shown. */
export function PersonaGrowthPanel() {
  const read = useServerFn(adminPersonaBenchmarks);
  const q = useQuery({ queryKey: ["admin-persona-benchmarks"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading persona evidence.</p>;
  if (q.isError) return <p className="font-mono text-xs">Persona benchmarks could not be read.</p>;
  const view = q.data;
  if (!view) return null;
  return (
    <section>
      <h2 className="text-xl">Persona benchmarks</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Super admin only. A1–A9 evidence counts for 7 days, 30 days, 6 months, and 1 year, shown together.
        Scores, pass marks, and weights are not set. This chart is separate from the trade promotion benchmark.
        Nothing here places, approves, or cancels a trade.
      </p>
      <div className="mt-4 space-y-4">
        {view.windows.map((span) => (
          <section key={span.id} className="border-2 border-line bg-bg-raised p-3">
            <h3 className="text-lg">{span.label}</h3>
            <ul className="mt-2 grid gap-2 sm:grid-cols-2">
              {PERSONA_AXES.map((axis) => (
                <li key={axis.id} className="border border-line bg-paper p-2 font-mono text-xs">
                  <span className="font-bold">{axis.id}</span> {axis.title}
                  <span className="ml-2">{span.counts[axis.id]}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}
