import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { VenueSurface } from "@/components/VenueSurface";
import { readPredictionMarkets, setPredictionMarkets } from "@/lib/prediction-markets.functions";

/**
 * The holder's opt-in to prediction-market betting. While off, the Kalshi
 * research agent and prediction-market Playbook entries are greyed out and do
 * not trade, not even on paper.
 */
export function PredictionMarketsOptIn() {
  const read = useServerFn(readPredictionMarkets);
  const write = useServerFn(setPredictionMarkets);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["prediction-markets"], queryFn: () => read(), retry: false });
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const on = q.data?.on === true;

  const change = async (next: boolean) => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await write({ data: { on: next } });
      if (!r.ok) setMsg(r.reason);
      else setMsg(next ? "Prediction-market betting is on. The Kalshi research agent starts at its next scan." : "Prediction-market betting is off. Prediction-market research agents and Playbook entries are paused.");
      setConfirming(false);
      void qc.invalidateQueries({ queryKey: ["prediction-markets"] });
      void qc.invalidateQueries({ queryKey: ["paper-tournament"] });
      void qc.invalidateQueries({ queryKey: ["playbook"] });
    } catch {
      setMsg("Not saved. Nothing changed; try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <VenueSurface venue="kalshi" className="panel mt-6 p-4" id="prediction-betting" as="section" aria-label="Prediction-market betting">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">Prediction-market betting</h2>
        <span className={`stencil border-2 border-line px-2 py-0.5 text-[10px] ${on ? "bg-on text-paper" : "bg-sunk"}`}>{q.isLoading ? "READING" : on ? "ON" : "OFF"}</span>
      </div>
      <p className="mt-1 max-w-3xl text-sm">
        Off by default. While it is off, the Kalshi prediction-market research agent in the Paper tournament and every prediction-market Playbook entry are greyed out and do not trade, not even on paper. Their budgets stay reserved. Turning it on starts them on paper; there is no live Kalshi order path yet.
      </p>
      {q.isError ? (
        <p className="mt-2 text-sm">Could not read your setting. It is treated as off.</p>
      ) : on ? (
        <button type="button" disabled={busy} onClick={() => void change(false)} className="stencil mt-3 min-h-11 border-2 border-line bg-paper px-3 disabled:opacity-50">
          {busy ? "Saving" : "Turn off prediction-market betting"}
        </button>
      ) : confirming ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span className="text-sm">Start the Kalshi research agent and prediction-market Playbook entries on paper?</span>
          <button type="button" disabled={busy} onClick={() => void change(true)} className="stencil min-h-11 border-2 border-line bg-lime px-3 disabled:opacity-50">
            {busy ? "Saving" : "Yes, turn it on"}
          </button>
          <button type="button" disabled={busy} onClick={() => setConfirming(false)} className="stencil min-h-11 border-2 border-line bg-paper px-3">
            Cancel
          </button>
        </div>
      ) : (
        <button type="button" disabled={busy || q.isLoading} onClick={() => setConfirming(true)} className="stencil mt-3 min-h-11 border-2 border-line bg-lime px-3 disabled:opacity-50">
          Turn on prediction-market betting
        </button>
      )}
      {msg && <p role="status" className="mt-2 font-mono text-xs">{msg}</p>}
    </VenueSurface>
  );
}
