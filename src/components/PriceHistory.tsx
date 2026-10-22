import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { coverageLine, STORE_PAIRS } from "@/domain/candles";

/** "price history: N candles since <date>" per pair, from the public price store. */
export function PriceHistory({ className = "" }: { className?: string }) {
  const q = useQuery({
    queryKey: ["candle-coverage"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("candle_coverage");
      if (error) throw new Error(error.message);
      return (data ?? []).map((r) => ({ pair: r.pair, candles: Number(r.candles), since: r.since }));
    },
    staleTime: 60_000,
  });
  const rows = q.data ?? [];
  const pairs = [...new Set([...STORE_PAIRS, ...rows.map((r) => r.pair)])].filter((p) => rows.some((r) => r.pair === p) || (STORE_PAIRS as readonly string[]).includes(p));
  return (
    <div className={`font-mono text-[11px] ${className}`}>
      <p className="stencil">Price history (Kraken public candles: 1m, 5m, 15m, 1h, 4h, 1d)</p>
      {q.isLoading && <p>Reading the price store.</p>}
      {q.error && <p>price history: not read ({q.error instanceof Error ? q.error.message : "error"})</p>}
      {q.data && (
        <ul className="mt-1 space-y-0.5">
          {pairs.map((p) => (
            <li key={p}>
              {p.replace(/^XBT\//, "BTC/")}: {coverageLine(rows.find((r) => r.pair === p))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
