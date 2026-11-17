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
import { getKillSwitchStatus, getTradingControl, setTradingState } from "@/lib/trading.functions";
import type { KillSwitchStatus } from "@/lib/trading-state.server";
import { overallStopLine, STOP_VENUE_LABEL, type StopVenue } from "@/domain/venue-stop";
import { cn } from "@/lib/utils";

type State = "running" | "paused" | "stopped";
const LABEL: Record<State, string> = { running: "Running", paused: "Paused", stopped: "Stopped" };
/** State dot: green Running, amber Paused, red Stopped. */
const DOT: Record<State, string> = { running: "bg-on", paused: "bg-amber", stopped: "bg-tie" };
/** Status word inside the circle, under the power icon. */
const WORD: Record<State, string> = { running: "RUNNING", paused: "PAUSED", stopped: "STOPPED" };

/**
 * The floating Kill switch, on every page: a red circle 30% smaller than the
 * Help button, centred just above it (bottom right), with the state (dot and
 * word) inside the circle, clear of the header, the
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
  const readStatus = useServerFn(getKillSwitchStatus);
  const status = useQuery({
    queryKey: ["kill-switch-status"],
    queryFn: () => readStatus({ data: undefined }),
    enabled: !!user && open,
    // Live while a Stop runs: the server writes each venue's progress as it goes.
    refetchInterval: busy ? 1000 : false,
  });
  const [notice, setNotice] = useState<string | null>(null);
  const state = control.data?.state ?? null;

  const change = async (next: State) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await write({ data: { state: next, via: "kill_switch" } });
      const parts = [`Trading is ${LABEL[next].toLowerCase()}.`];
      if (r.expired > 0) parts.push(`${r.expired} waiting proposal(s) expired.`);
      if (next !== "stopped" && r.cancelFailures.length > 0) parts.push(`Not cancelled: ${r.cancelFailures.join("; ")}`);
      setNotice(parts.join(" "));
      void qc.invalidateQueries({ queryKey: ["kill-switch-status"] });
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
        className="hard fixed bottom-[calc(21rem+env(safe-area-inset-bottom))] right-6 z-[45] flex size-9 flex-col items-center justify-center rounded-full border-2 border-line bg-tie text-background sm:bottom-[calc(88px+env(safe-area-inset-bottom))] sm:right-[33px] sm:size-[42px]"
      >
        <Power aria-hidden className={cn("shrink-0", state ? "size-3.5 sm:size-4" : "size-4 sm:size-5")} strokeWidth={2.75} />
        {state && (
          <span aria-hidden data-state={state} className="mt-px flex max-w-full items-center gap-[2px] leading-none">
            <span className={cn("size-[5px] shrink-0 rounded-full ring-1 ring-background sm:size-1.5", DOT[state])} />
            <span className="font-mono text-[5px] font-bold tracking-tight sm:text-[6px]">{WORD[state]}</span>
          </span>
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
                      <li>Every open order this app placed is cancelled at Kraken, Kalshi, Robinhood and the prediction market, and each venue is re-read to confirm. Protective stop-losses and trailing stops stay in place and are counted. Orders you placed yourself at a venue are left alone.</li>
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
                {user && (busy || status.data) && <VenueStatusList status={status.data ?? null} busy={busy} />}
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

const VENUES: readonly StopVenue[] = ["kraken", "kalshi", "robinhood"];

function clock(iso: string | null): string {
  if (!iso) return "not checked";
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

/** Per-venue result of the newest Stop, live while it runs. */
function VenueStatusList({ status, busy }: { status: KillSwitchStatus | null; busy: boolean }) {
  const run = status?.lastRun ?? null;
  const byVenue = new Map((run?.venues ?? []).map((v) => [v.venue, v]));
  const shown: StopVenue[] = [...VENUES, ...(byVenue.has("polymarket") ? (["polymarket"] as const) : [])];
  const finished = !busy && run?.finishedAtIso ? run.finishedAtIso : null;
  const verification = run?.via === "verification";
  const overall = finished && verification
    ? `Stop path check at ${clock(finished)}: open orders listed at each venue, trading state not changed`
    : finished
    ? overallStopLine(
        (run?.venues ?? []).map((v) => ({ ...v, cancelledIds: [] })),
        clock(finished),
      )
    : busy
      ? "Stopping: cancelling at each venue..."
      : null;
  const hasErrors = overall === "Stopped with errors, see below";
  return (
    <div className="space-y-2" aria-live="polite">
      {overall && (
        <p className={cn("border-2 border-line p-2 font-bold", hasErrors ? "bg-tie text-background" : finished ? "bg-lime text-ink" : "bg-paper text-ink")}>
          {overall}
          {run && !busy && <span className="block text-[11px] font-normal">{verification ? "Check started" : "Last Stop started"} {new Date(run.startedAtIso).toLocaleString()}</span>}
        </p>
      )}
      <ul className="space-y-2">
        {shown.map((venue) => {
          const v = byVenue.get(venue);
          const connected = v?.connected ?? (venue === "polymarket" ? null : status?.connections[venue as "kraken" | "kalshi" | "robinhood"] ?? null);
          return (
            <li key={venue} className="border-2 border-line bg-paper p-2 text-ink">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <strong className="stencil text-xs">{STOP_VENUE_LABEL[venue]}</strong>
                <span className="text-[11px]">{connected === null ? "reading..." : connected ? "connected" : "not connected"}</span>
              </div>
              {v && v.connected !== false && (
                <dl className="mt-1 grid grid-cols-2 gap-x-3 text-[11px] sm:grid-cols-4">
                  <div><dt className="text-ink-muted">Orders found</dt><dd>{v.found}</dd></div>
                  <div><dt className="text-ink-muted">Cancelled</dt><dd>{v.cancelled}</dd></div>
                  <div><dt className="text-ink-muted">Failed</dt><dd>{v.failed.length}</dd></div>
                  <div><dt className="text-ink-muted">Protective stops kept</dt><dd>{v.protectiveKept}</dd></div>
                </dl>
              )}
              {v && v.connected !== false && v.found === 0 && v.phase === "done" && v.failed.length === 0 && <p className="mt-1 text-[11px]">0 to cancel.</p>}
              {v && v.otherLeft > 0 && <p className="mt-1 text-[11px]">{v.otherLeft} open order(s) not placed by this app were left alone.</p>}
              {v?.failed.map((f) => (
                <p key={f.orderId} className="mt-1 break-words text-[11px] text-tie">
                  {f.orderId}: {f.error}
                </p>
              ))}
              <p className="mt-1 text-[11px] text-ink-muted">
                {v ? (v.phase === "done" ? `Last check ${clock(v.checkedAtIso)}` : `${v.phase}...`) : "No Stop run yet"}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
