import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { BucketStat } from "@/domain/trade-features";
import { MIN_CLOSED_FOR_SUGGESTION } from "@/domain/trade-features";
import { readWhatsWorking } from "@/lib/trade-features.functions";
import { useAuth } from "@/lib/auth";

function Table({ title, rows }: { title: string; rows: readonly BucketStat[] }) {
  return (
    <div className="panel p-3">
      <h3 className="stencil text-xs">{title}</h3>
      {rows.length === 0 ? (
        <p className="mt-2 font-mono text-xs text-ink-muted">No closed trades with this value recorded.</p>
      ) : (
        <table className="mt-2 w-full font-mono text-xs tabular-nums">
          <thead>
            <tr className="text-left text-ink-muted">
              <th className="py-1 font-normal">Bucket</th>
              <th className="py-1 text-right font-normal">Trades</th>
              <th className="py-1 text-right font-normal">Win rate</th>
              <th className="py-1 text-right font-normal">Avg P&amp;L</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.bucket} className="border-t border-line-soft">
                <td className="py-1">{r.bucket}</td>
                <td className="py-1 text-right">{r.trades}</td>
                <td className="py-1 text-right">{r.winRate}%</td>
                <td className={`py-1 text-right ${r.avgPnlPct < 0 ? "text-tie" : ""}`}>{r.avgPnlPct > 0 ? "+" : ""}{r.avgPnlPct}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

/** Win rate and average P&L by indicator bucket, pair and exit reason, from the stored snapshot of every trade. */
export function WhatsWorkingPanel() {
  const { user, ready } = useAuth();
  const read = useServerFn(readWhatsWorking);
  const q = useQuery({ queryKey: ["whats-working"], queryFn: () => read(), enabled: ready && !!user, staleTime: 60_000 });
  return (
    <section id="whats-working" className="mt-8 scroll-mt-20" aria-labelledby="whats-working-h">
      <h2 id="whats-working-h" className="text-xl">What's working</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">
        Every entry and exit stores the indicator values it was taken on. Closed trades, paper and live together, grouped by those values. Profit never feeds XP or rank. With {MIN_CLOSED_FOR_SUGGESTION} or more closed trades the risk review can suggest a change; nothing changes without you.
      </p>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading trade history.</p>}
      {q.error && <p className="mt-2 font-mono text-xs text-tie">{q.error instanceof Error ? q.error.message : "the read failed"}</p>}
      {q.data && q.data.closedTrades === 0 && (
        <p className="mt-2 font-mono text-xs text-ink-muted">No closed trade has a stored snapshot yet. Snapshots start with trades opened from 23 Oct 2026.</p>
      )}
      {q.data && q.data.closedTrades > 0 && q.data.overall && (
        <>
          <p className="mt-2 font-mono text-xs">
            {q.data.closedTrades} closed ({q.data.liveTrades} live, {q.data.paperTrades} paper) · win rate {q.data.overall.winRate}% · average {q.data.overall.avgPnlPct}% after fees
          </p>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <Table title="RSI at entry" rows={q.data.byRsi} />
            <Table title="Distance from the mean at entry" rows={q.data.byDistance} />
            <Table title="Pair" rows={q.data.byPair} />
            <Table title="Exit reason" rows={q.data.byExitReason} />
          </div>
        </>
      )}
    </section>
  );
}
