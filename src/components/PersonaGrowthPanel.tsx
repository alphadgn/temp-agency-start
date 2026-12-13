import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { adminPersonaGrowth } from "@/lib/persona-growth.functions";

/** SUPER ADMIN only. The server function checks the role again. No score is drawn. */
export function PersonaGrowthPanel() {
  const read = useServerFn(adminPersonaGrowth);
  const q = useQuery({ queryKey: ["admin-persona-growth"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading persona growth.</p>;
  if (q.isError) return <p className="font-mono text-xs">Persona growth could not be read.</p>;
  const data = q.data;
  if (!data) return null;
  const max = Math.max(1, ...data.growth.windows.flatMap((window) => window.axes.map((axis) => axis.evidence)));
  return (
    <section>
      <h2 className="text-xl">Persona growth</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Super admin only. Benchmarks A1–A9, adopted {data.growth.adoptedOn}. The 7-day, 30-day,
        6-month, and 1-year windows are shown together. Bars are evidence counts from closed trades
        and cycle verdicts. There is no pass mark, no weight, and no score. This is separate from
        the trade promotion benchmark. Nothing here places, approves, or cancels a trade.
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-4">
        {data.growth.windows.map((window) => (
          <section key={window.id} className="border-2 border-line bg-bg-raised p-3">
            <h3 className="text-lg">{window.title}</h3>
            <ul className="mt-3 space-y-2">
              {window.axes.map((axis) => (
                <li key={axis.id}>
                  <div className="flex justify-between font-mono text-[11px]">
                    <span>{axis.id} {axis.title}</span>
                    <span>{axis.score === null ? "no score" : axis.score} · {axis.evidence}</span>
                  </div>
                  <div className="mt-1 h-2 border border-line">
                    <div className="h-full bg-lime" style={{ width: `${(axis.evidence / max) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <h3 className="mt-6 text-lg">Learning records</h3>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Three layers: working memory from the latest cycle, episodic memory from closed trades, and
        semantic memory when a versioned role record exists. Retrieval is the latest version for that
        role. Deterministic gates stay in code.
      </p>
      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        {(["working", "episodic", "semantic"] as const).map((layer) => (
          <section key={layer} className="border-2 border-line p-3">
            <h4 className="font-bold">{layer}</h4>
            {data.learning[layer].length === 0 ? (
              <p className="mt-2 text-sm">No records yet.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {data.learning[layer].map((row) => (
                  <li key={`${row.source}:${row.sourceId}:${row.version}`} className="font-mono text-[11px]">
                    v{row.version} · {row.role} · {row.body}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </section>
  );
}
