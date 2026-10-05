import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { liveTradingStatus, setLiveTrading } from "@/lib/venues.functions";
import { MoneyMode } from "@/components/MoneyMode";
import { useConfirm } from "@/components/ConfirmDialog";

/** PAPER by default. LIVE is opt-in and every other live gate still applies. */
export function LiveOptIn() {
  const qc = useQueryClient();
  const get = useServerFn(liveTradingStatus);
  const set = useServerFn(setLiveTrading);
  const q = useQuery({ queryKey: ["live-enabled"], queryFn: () => get() });
  const m = useMutation({
    mutationFn: (enabled: boolean) => set({ data: { enabled } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["live-enabled"] }),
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
      <button
        type="button"
        disabled={q.isLoading || m.isPending}
        onClick={async () => {
          if (!live && !(await askConfirm({ title: "Switch to LIVE?", lines: ["Your TEMPs will trade real funds."], confirmLabel: "Switch to LIVE" }))) return;
          m.mutate(!live);
        }}
        className="mt-3 border-2 border-line bg-lime px-3 py-1 font-mono text-xs disabled:opacity-50"
      >
        {live ? "Switch back to PAPER" : "Switch to LIVE · real funds"}
      </button>
    </section>
  );
}
