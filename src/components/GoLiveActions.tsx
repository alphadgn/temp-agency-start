import { useState } from "react";
import { HolderBalanceConfirmation } from "@/components/HolderBalanceConfirmation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { goLive, goLiveReadiness, goPaper, stopLive } from "@/lib/go-live.functions";
import { liveTradingStatus } from "@/lib/venues.functions";
import type { GoLiveReadiness } from "@/domain/go-live";
import { useConfirm } from "@/components/ConfirmDialog";
import { venueSelectedClass } from "@/lib/venue-style";
import { cn } from "@/lib/utils";

/**
 * The one way to go live. "Go live" opens a dialog listing every
 * acknowledgment for this strategy and venue; one checkbox and one button then
 * switch everything in a single server transaction. Anything that blocks is
 * listed and nothing changes. "Go paper" and "Stop live" sit beside it.
 */

const REFRESH = [["strategies"], ["live-enabled"], ["automation"], ["trading-control"], ["assignments"], ["desk-status"]] as const;

export function GoLiveActions({
  strategyId,
  venue,
  armed,
  paperOnly = null,
}: {
  strategyId: string;
  venue: "kraken" | "robinhood";
  armed: boolean;
  /** Set for a strategy that can never trade real money: Go live is disabled with this reason (the server refuses it too). */
  paperOnly?: string | null;
}) {
  const qc = useQueryClient();
  const readLive = useServerFn(liveTradingStatus);
  const live = useQuery({ queryKey: ["live-enabled"], queryFn: () => readLive() });
  const ready = useServerFn(goLiveReadiness);
  const accept = useServerFn(goLive);
  const paper = useServerFn(goPaper);
  const stop = useServerFn(stopLive);
  const [askConfirm, confirmNode] = useConfirm();

  const [open, setOpen] = useState(false);
  const [readiness, setReadiness] = useState<GoLiveReadiness | null>(null);
  const [loading, setLoading] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [blockers, setBlockers] = useState<readonly string[]>([]);

  const refresh = () => Promise.all(REFRESH.map((k) => qc.invalidateQueries({ queryKey: [...k] })));

  const openDialog = async () => {
    setOpen(true);
    setAgreed(false);
    setReadiness(null);
    setBlockers([]);
    setResult(null);
    setLoading(true);
    try {
      const r = await ready({ data: { strategyId, venue } });
      setReadiness(r);
      setBlockers(r.blockers);
    } catch (e) {
      setBlockers([e instanceof Error ? e.message : "The checks could not be read. Nothing was changed."]);
    } finally {
      setLoading(false);
    }
  };

  const onAccept = async () => {
    setBusy("Going live.");
    try {
      const r = await accept({ data: { strategyId, venue, accepted: true } });
      if (!r.ok) {
        setBlockers(r.blockers);
        return;
      }
      setOpen(false);
      setResult({ ok: true, text: r.detail });
      await refresh();
    } catch (e) {
      setBlockers([e instanceof Error ? e.message : "Nothing was changed."]);
    } finally {
      setBusy(null);
    }
  };

  const onPaper = async () => {
    setBusy("Switching to paper.");
    setResult(null);
    try {
      const r = await paper({ data: { strategyId, venue } });
      setResult({ ok: r.ok, text: r.detail });
      await refresh();
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : "Nothing was changed." });
    } finally {
      setBusy(null);
    }
  };

  const onStop = async () => {
    const yes = await askConfirm({
      title: "Stop live trading?",
      lines: [
        "No new buys: every strategy is disarmed, the schedule is off and live funds are switched off.",
        "Open positions keep their protective stop, trim and take-profit sells.",
      ],
      confirmLabel: "Stop live",
    });
    if (!yes) return;
    setBusy("Stopping live.");
    setResult(null);
    try {
      const r = await stop();
      setResult({ ok: r.ok, text: r.detail });
      await refresh();
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : "Nothing was changed." });
    } finally {
      setBusy(null);
    }
  };

  const isLive = live.data?.liveEnabled === true;
  const btn = "stencil min-h-11 border-2 border-line px-3 py-2 text-xs hard-sm disabled:opacity-50";

  return (
    <div className="mt-2">
      {confirmNode}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void openDialog()}
          disabled={busy !== null || paperOnly !== null}
          aria-describedby={paperOnly ? `paper-only-${strategyId}` : undefined}
          className={cn(btn, "bg-amber")}
        >
          {paperOnly ? "Go live: not available" : armed && isLive ? "Live: review" : "Go live: real money"}
        </button>
        <button type="button" onClick={() => void onPaper()} disabled={busy !== null} className={cn(btn, "bg-paper")}>
          Go paper
        </button>
        {armed && isLive && (
          <button type="button" onClick={() => void onStop()} disabled={busy !== null} className={cn(btn, "bg-tie")}>
            Stop live
          </button>
        )}
      </div>
      {paperOnly && <p id={`paper-only-${strategyId}`} className="mt-2 border-2 border-line p-2 font-mono text-xs">{paperOnly}</p>}
      {busy && <p className="mt-2 font-mono text-xs text-ink-muted" aria-live="polite">{busy}</p>}
      {result && (
        <p className={cn("mt-2 border-2 p-2 font-mono text-xs", result.ok ? "border-line" : "border-tie")} role="status">
          {result.text}
        </p>
      )}

      <AlertDialog open={open} onOpenChange={(o) => { if (!o && busy === null) setOpen(false); }}>
        <AlertDialogContent className="z-[80] max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] w-[calc(100%-2rem)] overflow-y-auto rounded-none border-2 border-line bg-paper">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-left">
              Go live on{" "}
              <span className={cn("px-1", venueSelectedClass(venue))}>{venue === "kraken" ? "Kraken" : "Robinhood"}</span>
              {readiness?.strategyName ? `: ${readiness.strategyName}` : ""}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-3 text-left font-mono text-xs text-ink">
                {loading && <p>Checking every requirement on the server.</p>}
                {!loading && blockers.length > 0 && (
                  <div className="border-2 border-tie p-2" role="alert">
                    <p className="stencil">What is blocking. Nothing was changed.</p>
                    <ul className="mt-1 list-disc space-y-1 pl-4">
                      {blockers.map((b) => <li key={b}>{b}</li>)}
                    </ul>
                  </div>
                )}
                {!loading && readiness && readiness.acknowledgments.length > 0 && (
                  <div>
                    <p className="stencil">You are agreeing to all of this</p>
                    <ol className="mt-1 list-decimal space-y-1 pl-4">
                      {readiness.acknowledgments.map((a) => <li key={a}>{a}</li>)}
                    </ol>
                  </div>
                )}
                {!loading && readiness && readiness.sizes.length > 0 && (
                  <div>
                    <p className="stencil">Order size against the TEMP's drawdown ceiling</p>
                    <ul className="mt-1 space-y-0.5">
                      {readiness.sizes.map((s) => (
                        <li key={s.asset}>
                          {s.asset}: minimum order {s.minOrderUsd === null ? "unknown" : `$${s.minOrderUsd.toFixed(2)}`}; stake that fits{" "}
                          {s.fitStakeUsd === null ? "set per trade by the stop" : `$${s.fitStakeUsd.toFixed(2)}`}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {!loading && readiness && blockers.length === 0 && (
                  <>
                    <p>
                      Pressing the button does all of this at once: live funds on, Automatic on, every agreement recorded,
                      trading set to Running, the schedule on, the market set to this venue, your posted TEMPs moved to
                      this venue, and this strategy armed (any other is disarmed). One entry is written to your record.
                    </p>
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" className="size-5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
                      I accept and go live
                    </label>
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {open && <HolderBalanceConfirmation venue={venue} onConfirmed={() => void openDialog()} />}
          <AlertDialogFooter className="gap-2">
            <button type="button" className={cn(btn, "bg-paper")} disabled={busy !== null} onClick={() => setOpen(false)}>
              {blockers.length > 0 ? "Close" : "Cancel"}
            </button>
            {readiness && blockers.length === 0 && (
              <button
                type="button"
                className={cn(btn, "bg-amber")}
                disabled={!agreed || busy !== null || loading}
                onClick={() => void onAccept()}
              >
                {busy ?? "I accept and go live"}
              </button>
            )}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
