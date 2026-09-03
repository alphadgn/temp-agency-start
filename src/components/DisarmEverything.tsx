import { useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { disarmEverything } from "@/lib/wallet.functions";

/**
 * One control that stops everything: every armed strategy goes inert and the
 * trading switch goes off. It never touches the record, and it never places
 * or cancels anything at the venue.
 */
export function DisarmEverything({ onDone }: { onDone?: () => void }) {
  const disarm = useServerFn(disarmEverything);
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  return (
    <div className="border-2 border-line bg-bg-raised p-4">
      <p className="stencil text-fg-muted">Stop</p>
      <h2 className="mt-1 font-display text-lg font-black uppercase tracking-tight">Disarm everything</h2>
      <p className="mt-2 text-sm text-fg-muted">
        Every armed strategy goes inert and trading is switched off. Pending proposals stay on the
        record and can still be rejected; nothing already placed at the venue is touched.
      </p>
      <button
        type="button"
        disabled={working}
        onClick={async () => {
          setWorking(true);
          setMessage(null);
          try {
            const result = await disarm({ data: undefined });
            setMessage(
              `${result.strategiesDisarmed} ${result.strategiesDisarmed === 1 ? "strategy" : "strategies"} disarmed. Trading is off.`,
            );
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
