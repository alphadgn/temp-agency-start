import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { TradeModeSwitch } from "@/components/start-flow/flow-ui";
import { StrategyLink } from "@/components/StrategyLink";
import { getTradingControl, setAutomatic } from "@/lib/trading.functions";

/**
 * Manual / Automatic on the profile page. Turning Automatic on still happens
 * only in Go live. This switch can turn it off, and it reads the same profile row.
 */
export function ProfileTradingMode() {
  const read = useServerFn(getTradingControl);
  const writeAuto = useServerFn(setAutomatic);
  const qc = useQueryClient();
  const query = useQuery({ queryKey: ["trading-control"], queryFn: () => read({ data: undefined }) });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmAuto, setConfirmAuto] = useState(false);
  const control = query.data;
  if (!control) return null;

  async function turnOff(notices?: boolean) {
    setBusy(true);
    setNotice(null);
    try {
      const result = await writeAuto({ data: { automatic: false, notices } });
      setNotice(result.detail);
      void qc.invalidateQueries({ queryKey: ["trading-control"] });
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "That did not complete.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <TradeModeSwitch
        automatic={control.automatic}
        notices={control.automaticNotices}
        busy={busy}
        onManual={() => {
          if (!control.automatic) return;
          void turnOff();
        }}
        onAutomatic={() => {
          if (control.automatic) return;
          setConfirmAuto(true);
        }}
        onNotices={(on) => {
          setBusy(true);
          void writeAuto({ data: { automatic: true, notices: on } })
            .then((result) => {
              setNotice(result.detail);
              void qc.invalidateQueries({ queryKey: ["trading-control"] });
            })
            .catch((error: unknown) => setNotice(error instanceof Error ? error.message : "That did not complete."))
            .finally(() => setBusy(false));
        }}
      />
      {confirmAuto && (
        <div className="mt-3 max-w-xl border-2 border-line bg-paper p-3" role="alertdialog" aria-label="Switch Automatic on">
          <p className="text-sm">
            Automatic is switched on in one place: Go live on a strategy. That one dialog lists every
            agreement (live funds, autonomous placement, automatic exits, venue terms) and the caps
            as numbers, then switches everything together. Nothing is switched on from here.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <StrategyLink onClick={() => setConfirmAuto(false)} className="stencil flex min-h-11 items-center border-2 border-line bg-paper px-3 py-1">
              Open Strategy
            </StrategyLink>
            <button type="button" onClick={() => setConfirmAuto(false)} className="stencil min-h-11 border-2 border-line bg-paper px-3 py-1">
              Cancel
            </button>
          </div>
        </div>
      )}
      {notice && <p className="mt-2 font-mono text-xs" role="status">{notice}</p>}
    </>
  );
}
