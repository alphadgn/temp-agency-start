import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { readV14ResearchAdmin } from "@/lib/v14-admin.functions";
export function V14ResearchAdmin() {
  const read = useServerFn(readV14ResearchAdmin);
  const q = useQuery({ queryKey: ["v14-research-admin"], queryFn: () => read() });
  return <section>
    <h2 className="text-xl">Think Tank history</h2>
    {q.error && <p role="alert" className="mt-2 font-mono text-xs text-tie">{q.error.message}</p>}
    {q.data && <>
      <ul className="mt-3 font-mono text-xs">{q.data.runs.map((r) => <li key={r.id} className="border-b border-line-soft py-3">{r.cycle_at} · {r.status} · scoring trade: {r.designated_trade_id ?? "none"}</li>)}</ul>
      {!q.data.runs.length && <p className="mt-2 font-mono text-xs text-ink-muted">No v14 research cycles recorded.</p>}
      <h3 className="mt-6 text-lg">Reset and scoring history</h3><ul className="mt-2 font-mono text-xs">{q.data.events.map((e) => <li key={e.id} className="border-b border-line-soft py-2">{e.at} · {e.kind} · {e.points} points</li>)}</ul>
      <h3 className="mt-6 text-lg">Pending transfer review</h3><ul className="mt-2 font-mono text-xs">{q.data.reviews.map((r) => <li key={r.id} className="border-b border-line-soft py-2">TEMP {r.token_id} · {r.reason} · {r.status}</li>)}</ul>
      <h3 className="mt-6 text-lg">Pending promotion bonus</h3><ul className="mt-2 font-mono text-xs">{q.data.bonuses.map((b) => <li key={b.id} className="border-b border-line-soft py-2">TEMP {b.token_id} · {b.rank} · 50 points pending review</li>)}</ul>
    </>}
  </section>;
}