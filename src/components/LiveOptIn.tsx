import { Link } from "@tanstack/react-router";
import { StrategyLink } from "@/components/StrategyLink";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { liveTradingStatus } from "@/lib/venues.functions";
import { stopLive } from "@/lib/go-live.functions";
import { MoneyMode } from "@/components/MoneyMode";
import { useConfirm } from "@/components/ConfirmDialog";

/**
 * Shows PAPER or LIVE. Going live happens in one place: Go live on a
 * strategy, which switches every setting together. Stop live is here too.
 */
export function LiveOptIn() {
  const qc = useQueryClient();
  const get = useServerFn(liveTradingStatus);
  const stop = useServerFn(stopLive);
  const q = useQuery({ queryKey: ["live-enabled"], queryFn: () => get() });
  const m = useMutation({
    mutationFn: () => stop(),
    onSuccess: () =>
      Promise.all(
        [["live-enabled"], ["strategies"], ["automation"], ["trading-control"]].map((k) => qc.invalidateQueries({ queryKey: k })),
      ),
  });
  const live = q.data?.liveEnabled === true;
  const [askConfirm, confirmNode] = useConfirm();
  return (
    <section className="panel mt-6 p-4">
      {confirmNode}
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-base">Trading mode</h2>
        <MoneyMode mode={live ? "live" : "paper"} />
      </div>
      <p className="mt-2 text-sm">
        {live
          ? "Your TEMPs trade real funds at connected venues, inside your caps, kill switch and approval setting."
          : "Your TEMPs trade PAPER: fills are simulated at the real Kraken quote with fees and slippage. No real account is touched."}
      </p>
      <p className="mt-2 font-mono text-xs">
        Live is switched on in one place: press Go live on a strategy on the{" "}
        <StrategyLink className="underline">Strategy</StrategyLink> page. One dialog lists every agreement and cap and
        switches everything together, or lists exactly what is blocking and changes nothing.
      </p>
      {live && (
        <button
          type="button"
          disabled={m.isPending}
          onClick={async () => {
            const yes = await askConfirm({
              title: "Stop live trading?",
              lines: ["No new buys: strategies disarmed, schedule off, live off.", "Open positions keep their protective exits."],
              confirmLabel: "Stop live",
            });
            if (yes) m.mutate();
          }}
          className="stencil mt-3 min-h-11 border-2 border-line bg-tie px-3 py-1 text-xs disabled:opacity-50"
        >
          Stop live
        </button>
      )}
      {m.data && <p className="mt-2 font-mono text-xs" role="status">{m.data.detail}</p>}
    </section>
  );
}
