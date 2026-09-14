import { createFileRoute } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readTrackRecord } from "@/lib/backtest.functions";

export const Route = createFileRoute("/track-record")({
  head: () => ({
    meta: [
      { title: "Track record: TEMP Agency" },
      {
        name: "description",
        content:
          "The house strategies replayed over Kraken's own candle history: trades taken, hit rate, fees paid and the worst drawdown, with the limits of the replay stated.",
      },
      { property: "og:title", content: "Track record: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Every price printed on Kraken. A replay of the rules on past prices, not a claim about money that changed hands.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TrackRecordPage,
});

function usd(v: number): string {
  return `${v < 0 ? "-" : "+"}$${Math.abs(v).toFixed(2)}`;
}

function TrackRecordPage() {
  const read = useServerFn(readTrackRecord);
  const query = useQuery({
    queryKey: ["track-record"],
    queryFn: () => read({ data: { intervalMinutes: 60 as const } }),
  });
  const record = query.data;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Track record</h1>
      <p className="mt-2 max-w-3xl text-sm">
        Each house strategy is replayed bar by bar over Kraken's own hourly candles, using the same
        model, the same edge floor and the same taker fee the live desk uses.
      </p>

      {query.isLoading && <p className="mt-4 font-mono text-sm">Reading Kraken's candle history.</p>}
      {record?.problem && (
        <p className="mt-4 border-2 border-tie p-3 font-mono text-xs" role="alert">
          Kraken's history could not be read, so there is nothing to replay: {record.problem}
        </p>
      )}

      {record && record.pairs.length > 0 && (
        <>
          <p className="mt-2 font-mono text-xs text-ink-muted">
            {record.pairs.join(", ")} · {record.barsPerPair} hourly bars a pair · fee{" "}
            {(record.feeRate * 100).toFixed(2)}% each way · read {record.readAtIso}
          </p>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            {record.runs.map((run) => (
              <section key={run.preset} className="panel p-4">
                <h2 className="text-xl">{run.name}</h2>
                <p className="mt-1 text-sm">{run.summary}</p>
                <dl className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs">
                  <dt className="text-ink-muted">Trades</dt>
                  <dd className="tabular-nums">{run.trades}</dd>
                  <dt className="text-ink-muted">Hit rate</dt>
                  <dd className="tabular-nums">
                    {run.hitRate === null ? "no trades" : `${Math.round(run.hitRate * 100)}%`}
                  </dd>
                  <dt className="text-ink-muted">Net after fees</dt>
                  <dd className="tabular-nums">{run.trades === 0 ? "no trades" : usd(run.netPnlUsd)}</dd>
                  <dt className="text-ink-muted">Worst drawdown</dt>
                  <dd className="tabular-nums">${run.maxDrawdownUsd.toFixed(2)}</dd>
                  <dt className="text-ink-muted">Stake a trade</dt>
                  <dd className="tabular-nums">${run.stakeUsd.toFixed(2)}</dd>
                  <dt className="text-ink-muted">Gap demanded</dt>
                  <dd className="tabular-nums">{run.edgeFloorPoints}% from fair value</dd>
                </dl>

                <table className="mt-3 w-full border-collapse text-left font-mono text-[11px]">
                  <thead>
                    <tr className="border-b-2 border-line">
                      <th scope="col" className="stencil py-1 text-ink-muted">Pair</th>
                      <th scope="col" className="stencil py-1 text-ink-muted">Trades</th>
                      <th scope="col" className="stencil py-1 text-ink-muted">Net</th>
                      <th scope="col" className="stencil py-1 text-ink-muted">Stood aside</th>
                    </tr>
                  </thead>
                  <tbody>
                    {run.pairs.map((p) => (
                      <tr key={p.pair} className="border-b-2 border-line-soft">
                        <td className="py-1">{p.pair}</td>
                        <td className="py-1 tabular-nums">{p.trades.length}</td>
                        <td className="py-1 tabular-nums">
                          {p.trades.length === 0 ? "none" : usd(p.netPnlUsd)}
                        </td>
                        <td className="py-1 tabular-nums">{p.standAsides}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            ))}
          </div>

          <p className="mt-4 border-2 border-line bg-sunk p-3 font-mono text-xs">{record.note}</p>
        </>
      )}
    </main>
  );
}
