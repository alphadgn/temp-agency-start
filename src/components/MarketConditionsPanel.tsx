import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { MarketConditionsList } from "@/components/MarketConditionsList";
import { scanListRowFromStored } from "@/domain/scan-pipeline";
import { readMarketConditions, runMarketConditionsNow } from "@/lib/market-conditions.functions";

export function MarketConditionsPanel() {
  const read = useServerFn(readMarketConditions);
  const run = useServerFn(runMarketConditionsNow);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["market-conditions"], queryFn: () => read(), refetchInterval: 5 * 60_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = (q.data?.rows ?? []).map((row) => scanListRowFromStored({ ...row, indicators: row.indicators as unknown as Record<string, unknown> }));

  const runNow = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await run();
      if (!r.ok) setError(r.error ?? "Not updated.");
      void qc.invalidateQueries({ queryKey: ["market-conditions"] });
    } catch {
      setError("Not updated.");
    } finally {
      setBusy(false);
    }
  };

  if (q.isLoading) {
    return (
      <section id="market-conditions" className="panel mt-8 p-3">
        <h2 className="text-xl">Current Market Conditions, NFA</h2>
        <p className="mt-3 font-mono text-xs">Loading...</p>
      </section>
    );
  }

  return <MarketConditionsList rows={rows} busy={busy} error={error} onRefresh={() => void runNow()} />;
}
