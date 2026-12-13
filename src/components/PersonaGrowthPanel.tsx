import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { adminPersonaGrowth } from "@/lib/persona-growth.functions";

/** Super admin only. The server checks the role again. No scores are shown. */
export function PersonaGrowthPanel() {
  const read = useServerFn(adminPersonaGrowth);
  const q = useQuery({ queryKey: ["admin-persona-growth"], queryFn: () => read() });
  if (q.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading persona evidence.</p>;
  if (q.isError) return <p className="font-mono text-xs">Persona evidence could not be read.</p>;
  const windows = q.data?.windows ?? [];
  return (
    <section>
      <h2 className="text-xl">Persona growth</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Super admin only. A1 through A9 from recorded evidence. 7 days, 30 days, 6 months and 1 year
        are shown together. There is no pass mark, weight or score. This is separate from the trade
        promotion benchmark. Closed-trade counting on that benchmark is unchanged. Nothing here
        places, approves or cancels a trade.
      </p>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {windows.map((window) => (
          <article key={window.id} className="border-2 border-line bg-bg-raised p-3">
            <h3 className="text-lg">{window.label}</h3>
            <p className="font-mono text-[11px] text-ink-muted">{window.from.slice(0, 10)} to {window.to.slice(0, 10)}</p>
            <ul className="mt-2 space-y-1">
              {window.axes.map((axis) => (
                <li key={axis.id} className="flex justify-between gap-3 font-mono text-xs">
                  <span>{axis.id} {axis.title}</span>
                  <span>{axis.evidence} evidence · {axis.supported} supported · {axis.contradicted} contradicted</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
}
