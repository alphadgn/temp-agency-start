import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { disconnectRobinhood, robinhoodStatus, verifyRobinhood } from "@/lib/venues.functions";
import { MoneyMode } from "@/components/MoneyMode";

/** Same pattern as the Kraken panel: connect, verify, disconnect. */
export function RobinhoodPanel() {
  const qc = useQueryClient();
  const status = useServerFn(robinhoodStatus);
  const verify = useServerFn(verifyRobinhood);
  const disconnect = useServerFn(disconnectRobinhood);
  const q = useQuery({ queryKey: ["robinhood-status"], queryFn: () => status() });
  const v = useMutation({ mutationFn: () => verify() });
  const d = useMutation({
    mutationFn: () => disconnect(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["robinhood-status"] }),
  });
  const cap = q.data;

  return (
    <section className="panel p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base">Robinhood</h2>
        <MoneyMode mode="live" />
      </div>
      <p className="mt-2 font-mono text-xs">
        {q.isLoading ? "Checking..." : cap?.connected ? "Connected" : "Not connected"}
      </p>
      {cap && <p className="mt-2 text-sm text-ink-muted">{cap.detail}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!cap?.configured}
          className="border-2 border-line bg-lime px-3 py-1 font-mono text-xs disabled:opacity-50"
          title={cap?.configured ? undefined : "Not configured on this server"}
        >
          Connect
        </button>
        <button
          type="button"
          onClick={() => v.mutate()}
          className="border-2 border-line bg-paper px-3 py-1 font-mono text-xs"
        >
          Verify
        </button>
        <button
          type="button"
          disabled={!cap?.connected || d.isPending}
          onClick={() => d.mutate()}
          className="border-2 border-line bg-paper px-3 py-1 font-mono text-xs disabled:opacity-50"
        >
          Disconnect
        </button>
      </div>
      {!cap?.configured && cap && (
        <p className="mt-2 font-mono text-[11px] text-ink-faint">Not configured on this server.</p>
      )}
      {v.data && <p className="mt-2 font-mono text-[11px]">{v.data.detail}</p>}
    </section>
  );
}
