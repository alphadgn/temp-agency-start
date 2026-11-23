import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readMarketConditions, runMarketConditionsNow } from "@/lib/market-conditions.functions";
import { MarketOverlaysReadout } from "@/components/MarketOverlaysReadout";

const LEAN: Record<string, string> = { long: "LEAN LONG", short: "LEAN SHORT", no_trade: "NO TRADE" };

export function MarketConditionsPanel() {
  const read = useServerFn(readMarketConditions);
  const run = useServerFn(runMarketConditionsNow);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["market-conditions"], queryFn: () => read(), refetchInterval: 5 * 60_000 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rows = q.data?.rows ?? [];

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

  return (
    <section id="market-conditions" className="mt-8">
      <h2 className="text-xl">Current Market Conditions, NFA</h2>
      <p className="mt-2 max-w-3xl text-sm">
        Every 4 hours: BTC, ETH and SOL read from Kraken public 4h candles. Informational only. Not financial advice. Nothing here places or proposes an order, and NO TRADE is a valid result.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy} onClick={() => void runNow()} className="stencil border-2 border-line bg-paper px-3 py-2 disabled:opacity-60">
          {busy ? "Reading..." : "Update now"}
        </button>
        {rows[0] && <span className="font-mono text-[11px] text-ink-muted">Updated {new Date(rows[0].createdAt).toISOString().slice(0, 16).replace("T", " ")} UTC</span>}
        {error && <span className="font-mono text-xs text-tie">{error}</span>}
      </div>
      {q.isLoading ? (
        <p className="mt-3 font-mono text-xs">Loading...</p>
      ) : rows.length === 0 ? (
        <p className="panel mt-3 p-3 text-sm">No reading yet. The first one arrives with the next 4-hour run.</p>
      ) : (
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          {rows.map((r) => (
            <article key={r.asset} className="panel p-3">
              <div className="flex items-baseline justify-between">
                <h3 className="text-lg">{r.asset}</h3>
                <span className="font-mono text-xs">{r.price === null ? "price unknown" : `$${r.price.toLocaleString()}`}</span>
              </div>
              <p className="stencil mt-1 text-sm font-bold">{LEAN[r.lean]} · {r.confidence} confidence</p>
              <p className="mt-1 text-xs">{r.reason}</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-2 font-mono text-[11px]">
                <dt className="text-ink-muted">Entry idea</dt><dd>{r.entryIdea ?? "none"}</dd>
                <dt className="text-ink-muted">Invalidation</dt><dd>{r.invalidation ?? "none"}</dd>
                <dt className="text-ink-muted">RSI 14</dt><dd>{r.indicators.rsi14 ?? "unknown"}</dd>
                <dt className="text-ink-muted">Trend</dt><dd>{r.indicators.trend}</dd>
                <dt className="text-ink-muted">Volume vs 20</dt><dd>{r.indicators.volumeRatio === null ? "unknown" : `${r.indicators.volumeRatio}x`}</dd>
              </dl>
              {r.indicators.confluence ? (
                <div className="mt-3 border-t-2 border-line pt-2">
                  <p className="stencil text-xs font-bold">Confluence {r.indicators.confluence.score} / 5 · {r.indicators.confluence.grade}</p>
                  <p className="mt-1 text-xs">Setup: {r.indicators.confluence.setup}</p>
                  <ul className="mt-1 space-y-0.5 font-mono text-[11px]">
                    {r.indicators.confluence.factors.map((f) => (
                      <li key={f.key}>[{f.present ? "x" : " "}] {f.label}: {f.detail}</li>
                    ))}
                  </ul>
                  <p className="mt-1 font-mono text-[11px] text-ink-muted">Volatility: {r.indicators.confluence.volatility} · ATR 14 {r.indicators.confluence.atr14 ?? "unknown"}</p>
                </div>
              ) : (
                <p className="mt-2 font-mono text-[11px] text-ink-muted">Confluence arrives with the next 4-hour run.</p>
              )}
              <MarketOverlaysReadout overlays={r.indicators.overlays} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
