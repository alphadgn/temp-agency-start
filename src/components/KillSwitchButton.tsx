import { useState } from "react";
import { Power } from "lucide-react";
import { useLocation } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useAuth } from "@/lib/auth";
import { requestWalletDialog } from "@/lib/wallet-slots";
import { getTradingControl, setTradingState } from "@/lib/trading.functions";
import { cn } from "@/lib/utils";

type State = "running" | "paused" | "stopped";
const LABEL: Record<State, string> = { running: "Running", paused: "Paused", stopped: "Stopped" };
/** State dot: green Running, amber Paused, red Stopped. */
const DOT: Record<State, string> = { running: "bg-on", paused: "bg-amber", stopped: "bg-tie" };

/**
 * The floating Kill switch, on every page: a red circle the size of the Help
 * button, stacked just above it (bottom right), clear of the header, the
 * automation bar and the notifications button (bottom left). Confirming calls the same
 * server function as the trading bar's Stop (`setTradingState`), so there is
 * one switch and one source of truth.
 */
export function KillSwitchButton() {
  const { user, ready } = useAuth();
  const path = useLocation({ select: (l) => l.pathname });
  const read = useServerFn(getTradingControl);
  const write = useServerFn(setTradingState);
  const qc = useQueryClient();
  const control = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => read({ data: undefined }),
    enabled: !!user,
    refetchInterval: 30_000,
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const state = control.data?.state ?? null;

  const change = async (next: State) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await write({ data: { state: next, via: "kill_switch" } });
      const parts = [`Trading is ${LABEL[next].toLowerCase()}.`];
      if (r.expired > 0) parts.push(`${r.expired} waiting proposal(s) expired.`);
      if (next === "stopped") parts.push(`${r.cancelled} open order(s) cancelled.`);
      if (r.cancelFailures.length > 0) parts.push(`Not cancelled: ${r.cancelFailures.join("; ")}`);
      setNotice(parts.join(" "));
      void qc.invalidateQueries({ queryKey: ["trading-control"] });
      void qc.invalidateQueries({ queryKey: ["proposals"] });
      void qc.invalidateQueries({ queryKey: ["notifications"] });
      void qc.invalidateQueries({ queryKey: ["funds"] });
      void qc.invalidateQueries({ queryKey: ["kraken-portfolio"] });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "That did not complete. Trading state is unchanged; try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!ready) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setNotice(null);
          setOpen(true);
        }}
        aria-haspopup="dialog"
        aria-label={state ? `Kill switch: ${LABEL[state]}` : "Kill switch"}
        title={state ? `Kill switch: ${LABEL[state]}` : "Kill switch"}
        className="hard fixed bottom-[calc(80px+env(safe-area-inset-bottom))] right-4 z-[45] grid size-[52px] place-items-center rounded-full border-2 border-line bg-tie text-background sm:bottom-[calc(88px+env(safe-area-inset-bottom))] sm:right-6 sm:size-[60px]"
      >
        <Power aria-hidden className="size-6 sm:size-7" strokeWidth={2.75} />
        {state && (
          <span
            aria-hidden
            data-state={state}
            className={cn("absolute -right-0.5 -top-0.5 size-4 rounded-full border-2 border-line ring-2 ring-background sm:size-[18px]", DOT[state])}
          />
        )}
      </button>

      <AlertDialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <AlertDialogContent className="z-[80] max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[calc(100%-2rem)] overflow-y-auto rounded-none border-2 border-line bg-paper">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-left">Kill switch</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-left font-mono text-sm break-words text-ink-muted">
                {!user ? (
                  <p>The kill switch stops your TEMPs trading. Sign in with your wallet to use it.</p>
                ) : (
                  <>
                    <p>
                      Trading is now: <strong className="text-ink">{state ? LABEL[state] : "reading…"}</strong>
                    </p>
                    <p>Stop all trading does this, straight away:</p>
                    <ul className="list-disc space-y-1 pl-5">
                      <li>No new trades are proposed or placed, paper or live.</li>
                      <li>Proposals waiting for you expire.</li>
                      <li>Every open order this app placed is cancelled at Kraken, Robinhood and the prediction market.</li>
                      <li>It lands mid-run: a desk already working checks the switch before each order and stops.</li>
                      <li>It is written to your employment record and sent to you as a critical notification.</li>
                    </ul>
                    <p>
                      Protective exits (stop-loss, trailing stop, take-profit) on positions you already hold keep
                      running. The switch itself never sells, withdraws or transfers anything.
                    </p>
                    <p>Pause only stops new trades; open orders stay open. Resume starts trading again.</p>
                  </>
                )}
                {notice && (
                  <p role="status" className="border-2 border-line bg-paper p-2 text-ink">
                    {notice}
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={() => setOpen(false)}
              className="stencil min-h-11 border-2 border-line bg-paper px-3 disabled:opacity-50"
            >
              {notice ? "Close" : "Cancel"}
            </button>
            {!user ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  requestWalletDialog(path);
                }}
                className="stencil min-h-11 border-2 border-line bg-lime px-3"
              >
                Sign in
              </button>
            ) : (
              <>
                {state !== null && state !== "running" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void change("running")}
                    className="stencil min-h-11 border-2 border-line bg-lime px-3 disabled:opacity-50"
                  >
                    Resume trading
                  </button>
                )}
                {state === "running" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void change("paused")}
                    className="stencil min-h-11 border-2 border-line bg-amber px-3 disabled:opacity-50"
                  >
                    Pause
                  </button>
                )}
                {state !== null && state !== "stopped" && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void change("stopped")}
                    className="stencil min-h-11 border-2 border-line bg-tie px-3 text-background disabled:opacity-50"
                  >
                    {busy ? "Stopping…" : "Stop all trading"}
                  </button>
                )}
              </>
            )}
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
