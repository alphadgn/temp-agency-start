import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { listSpotBoard } from "@/lib/desk-run.functions";

/**
 * Kraken spot, on the same board as Polymarket. Live prices, the pair's own
 * model, and a pair that cannot be priced says so rather than showing zero.
 */
export function SpotBoardPanel() {
  const read = useServerFn(listSpotBoard);
  const query = useQuery({
    queryKey: ["spot-board"],
    queryFn: () => read({ data: undefined }),
    refetchInterval: 60_000,
  });
  const data = query.data ?? null;

  return (
    <section className="mt-8">
      <h2 className="text-xl">Kraken spot</h2>
      <p className="mt-1 font-mono text-[11px] text-ink-muted">
        Spot only, limit only, buy only. Everything here still goes through the Risk Supervisor and
        still needs your approval before an order exists.
      </p>

      {query.isLoading && <p className="mt-3 font-mono text-xs">Reading Kraken…</p>}

      {data && data.priceable.length > 0 && (
        <div className="mt-3 overflow-x-auto"><table className="w-full border-2 border-line font-mono text-xs">
          <thead className="bg-sunk">
            <tr className="text-left">
              <th className="p-2">Pair</th>
              <th className="p-2">Costs</th>
              <th className="p-2">Model</th>
              <th className="p-2">Edge</th>
              <th className="p-2">Noise</th>
            </tr>
          </thead>
          <tbody>
            {data.priceable.map((row) => (
              <tr key={row.pairId} className="border-t-2 border-line-soft">
                <td className="p-2">{row.pairId}</td>
                <td className="p-2 tabular-nums">{row.costPrice.toFixed(2)}</td>
                <td className="p-2 tabular-nums">{row.fairValue.toFixed(2)}</td>
                <td className="p-2 tabular-nums">{row.edgePoints.toFixed(2)}pt</td>
                <td className="p-2 tabular-nums">
                  {row.zScore === null ? "no volatility estimate" : `${row.zScore.toFixed(2)} sd`}
                </td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}

      {data && data.priceable.length === 0 && (
        <p className="mt-3 font-mono text-xs text-ink-muted">
          No Kraken pair clears its own noise right now, so there is nothing to act on.
        </p>
      )}

      {data && data.unpriceable.length > 0 && (
        <ul className="mt-2 space-y-1 font-mono text-[11px] text-ink-muted">
          {data.unpriceable.map((u) => (
            <li key={u.pairId}>
              {u.pairId}: {u.reason}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
