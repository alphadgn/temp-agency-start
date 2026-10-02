import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQueryClient } from "@tanstack/react-query";
import { disarmEverything } from "@/lib/wallet.functions";

/**
 * One control that stops new trading: every armed strategy goes inert, the
 * schedule and Automatic go off, trading is paused and waiting proposals
 * expire. Orders already placed and open positions are not touched: they run
 * to their exit as they would.
 */
export function DisarmEverything({ onDone }: { onDone?: () => void }) {
  const disarm = useServerFn(disarmEverything);
  const queryClient = useQueryClient();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <div className="border-2 border-line bg-bg-raised p-4">
      <p className="stencil text-fg-muted">Stop</p>
      <h2 className="mt-1 font-display text-lg font-black uppercase tracking-tight">Disarm everything</h2>
      <p className="mt-2 text-sm text-fg-muted">
        Your TEMPs stop placing new trades: every strategy is disarmed, the schedule and Automatic
        go off, and trades waiting for your approval are dropped. Orders already placed keep
        running and take profit as they would.
      </p>
      <button
        type="button"
        disabled={working}
        onClick={async () => {
          setWorking(true);
          setMessage(null);
          try {
            const result = await disarm({ data: undefined });
            const parts = [
              `${result.strategiesDisarmed} ${result.strategiesDisarmed === 1 ? "strategy" : "strategies"} disarmed.`,
              `${result.expired} waiting trade(s) dropped.`,
              "No new trades will be placed. Orders already placed keep running.",
            ];
            setMessage(parts.join(" "));
            void queryClient.invalidateQueries();
            onDone?.();
          } catch {
            setMessage("That did not complete. Nothing changed.");
          } finally {
            setWorking(false);
          }
        }}
        className="mt-3 border-2 border-line bg-tie px-4 py-2 font-display text-sm font-black uppercase tracking-tight text-bg-raised disabled:opacity-60"
      >
        {working ? "Disarming…" : "Disarm everything"}
      </button>
      {message ? <p className="mt-2 font-mono text-xs text-fg-muted">{message}</p> : null}
    </div>
  );
}
