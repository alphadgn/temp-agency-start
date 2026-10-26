import { useEffect, useState } from "react";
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

/**
 * The floating Kill switch, on every page. It floats just below the sticky
 * header so it never covers the header controls. Confirming calls the same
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
  const [top, setTop] = useState<number | null>(null);

  // Sit just under the sticky header, whatever its height (the trading bar wraps on phones).
  useEffect(() => {
    const header = document.querySelector<HTMLElement>("[data-site-header]");
    if (!header) return;
    const place = () => setTop(Math.max(0, header.getBoundingClientRect().bottom) + 8);
    place();
    const ro = new ResizeObserver(place);
    ro.observe(header);
    window.addEventListener("scroll", place, { passive: true });
    window.addEventListener("resize", place);
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", place);
      window.removeEventListener("resize", place);
    };
  }, [user?.id]);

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

  if (!ready || top === null) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setNotice(null);
          setOpen(true);
        }}
        style={{ top }}
        aria-haspopup="dialog"
        aria-label={state ? `Kill switch. Trading is ${LABEL[state]}` : "Kill switch"}
        className="stencil fixed right-3 z-[45] flex min-h-11 items-center gap-2 border-2 border-line bg-tie px-3 text-xs text-background hard-sm sm:right-4"
      >
        <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full border-2 border-current bg-background" />
        Kill switch
        {state && (
          <span className={cn("border-l-2 border-current pl-2 text-[10px]")}>{LABEL[state]}</span>
        )}
      </button>

      <AlertDialog open={open} onOpenChange={(o) => { if (!busy) setOpen(o); }}>
        <AlertDialogContent className="z-[80] max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[calc(100%-2rem)] overflow-y-auto rounded-none border-2 border-line bg-bg-raised">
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
