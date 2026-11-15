import { useState } from "react";
import { StrategyLink } from "@/components/StrategyLink";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { StatusPill } from "@/components/start-flow/flow-ui";
import { getTradingControl, setTradingState } from "@/lib/trading.functions";
import { listAssignments, standDown } from "@/lib/assignments.functions";
import { DESK_TITLE } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { cn } from "@/lib/utils";

/**
 * The holder's kill switch and the trade mode (Manual or Automatic), on every
 * signed-in page. Manual: each trade waits for the holder in a window.
 * Automatic: trades are placed as soon as they clear every check.
 * Running, Paused, Stopped. Stop asks first: stop everything (this app's open
 * orders are cancelled), or pick jobs by number and stand only those TEMPs
 * down. Nothing ever sells, withdraws or transfers.
 */

type State = "running" | "paused" | "stopped";

/** Every control in the bar: one height, one size, one line. */
const CHIP =
  "stencil inline-flex min-h-11 items-center whitespace-nowrap border-2 border-line px-2.5 sm:min-h-7 sm:px-1.5 text-[10px] leading-none";

const LABEL: Record<State, string> = { running: "Running", paused: "Paused", stopped: "Stopped" };

function when(iso: string): string {
  const d = new Date(iso);
  if (d.getTime() <= 0) return "never";
  return d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

export function TradingControl() {
  const read = useServerFn(getTradingControl);
  const writeState = useServerFn(setTradingState);
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => read({ data: undefined }),
    refetchInterval: 30_000,
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /** The Stop window: closed, asking "Stop all or #", or listing the running jobs. */
  const [stopStep, setStopStep] = useState<"closed" | "ask" | "pick">("closed");
  const postingsFn = useServerFn(listAssignments);
  const standDownFn = useServerFn(standDown);
  const jobs = useQuery({
    queryKey: ["assignments"],
    queryFn: () => postingsFn(),
    enabled: stopStep === "pick",
  });
  const running = (jobs.data ?? []).filter((a) => a.active);

  const c = query.data;
  const refreshAll = () => {
    void qc.invalidateQueries({ queryKey: ["trading-control"] });
    void qc.invalidateQueries({ queryKey: ["proposals"] });
    void qc.invalidateQueries({ queryKey: ["funds"] });
    void qc.invalidateQueries({ queryKey: ["kraken-portfolio"] });
  };

  const change = async (state: State) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await writeState({ data: { state } });
      const parts = [`Trading is ${LABEL[state].toLowerCase()}.`];
      if (r.expired > 0) parts.push(`${r.expired} waiting proposal(s) expired.`);
      if (state === "stopped") parts.push(`${r.cancelled} open order(s) cancelled.`);
      if (r.cancelFailures.length > 0) parts.push(`Not cancelled: ${r.cancelFailures.join("; ")}`);
      setNotice(parts.join(" "));
      refreshAll();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "That did not complete.");
    } finally {
      setBusy(false);
    }
  };

  const stopOne = async (assignmentId: string, tempId: number) => {
    setBusy(true);
    setNotice(null);
    try {
      await standDownFn({ data: { assignmentId } });
      setNotice(`${padTokenId(tempId)} stopped. Its orders already placed stay open.`);
      await qc.invalidateQueries({ queryKey: ["assignments"] });
      refreshAll();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "That did not complete.");
    } finally {
      setBusy(false);
    }
  };

  if (!c) return null;

  return (
    <div className="trading-control">
      <StatusPill
        label={c.state === "paused" ? "Paused" : c.state === "stopped" ? "Stopped" : "Running"}
        busy={busy}
        onPauseAll={() => {
          setStopStep("closed");
          void change("paused");
        }}
        onStopAll={() => setStopStep("ask")}
        onResume={() => {
          setStopStep("closed");
          void change("running");
        }}
      />

      {stopStep !== "closed" && (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 p-4">
          <div
            className="border-2 border-line bg-paper p-3 hard-sm"
            role="alertdialog"
            aria-label="Stop"
          >
            {stopStep === "ask" ? (
              <>
                <p className="text-sm">Stop everything, or pick the jobs to stop by number?</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setStopStep("closed");
                      void change("stopped");
                    }}
                    className="stencil border-2 border-line bg-tie px-3 py-1 text-background disabled:opacity-50"
                  >
                    Stop all
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setStopStep("pick")}
                    className="stencil border-2 border-line bg-lime px-3 py-1 disabled:opacity-50"
                  >
                    #
                  </button>
                  <button
                    type="button"
                    onClick={() => setStopStep("closed")}
                    className="stencil border-2 border-line bg-paper px-3 py-1"
                  >
                    Cancel
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="text-sm">
                  Running jobs. Stop the ones you choose; the rest keep working.
                </p>
                {jobs.isLoading ? (
                  <p className="mt-2 font-mono text-xs">Reading your jobs…</p>
                ) : running.length === 0 ? (
                  <p className="mt-2 font-mono text-xs">
                    No job is running.{" "}
                    <Link to="/hire" className="underline" onClick={() => setStopStep("closed")}>
                      Hire a TEMP
                    </Link>{" "}
                    to start one.
                  </p>
                ) : (
                  <ul className="mt-2 divide-y-2 divide-line-soft border-2 border-line">
                    {running.map((a) => (
                      <li
                        key={a.id}
                        className="flex items-center justify-between gap-2 px-2 py-1.5"
                      >
                        <span className="font-mono text-xs">
                          <strong>{padTokenId(a.tempId)}</strong> · {DESK_TITLE[a.desk]}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void stopOne(a.id, a.tempId)}
                          className={cn(CHIP, "bg-paper disabled:opacity-50")}
                        >
                          Stop
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setStopStep("ask")}
                    className="stencil border-2 border-line bg-paper px-3 py-1"
                  >
                    Back
                  </button>
                  <button
                    type="button"
                    onClick={() => setStopStep("closed")}
                    className="stencil border-2 border-line bg-paper px-3 py-1"
                  >
                    Done
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {notice && (
        <p className="mx-auto max-w-6xl px-4 pb-2 font-mono text-xs" role="status">
          <NoticeText text={notice} />
          {/strateg/i.test(notice) && !c.automatic && (
            <>
              {" "}
              <StrategyLink className="underline">
                Arm a strategy
              </StrategyLink>
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** The part of a notice that says which strategy was armed, and its limits, in bold. */
/** Pause all and Stop all in the menu. Same server path as the header pill. */
export function MenuTradingActions({ onDone }: { onDone: () => void }) {
  const writeState = useServerFn(setTradingState);
  const qc = useQueryClient();
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  async function set(state: "paused" | "stopped") {
    setBusy(true);
    try {
      await writeState({ data: { state } });
      void qc.invalidateQueries({ queryKey: ["trading-control"] });
      setAsk(false);
      onDone();
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-2 py-3">
      <button type="button" className="text-left font-display text-base font-bold uppercase tracking-tight" disabled={busy} onClick={() => void set("paused")}>
        Pause all
      </button>
      <button type="button" className="text-left font-display text-base font-bold uppercase tracking-tight" disabled={busy} onClick={() => setAsk(true)}>
        Stop all
      </button>
      {ask && (
        <div role="alertdialog" aria-label="Stop all" className="border-2 border-line p-2 text-sm">
          <p>Stop all trading? Open orders this app placed are cancelled. Protective exits stay.</p>
          <button type="button" className="mt-2 underline" disabled={busy} onClick={() => void set("stopped")}>
            Stop all
          </button>
          <button type="button" className="ml-3 underline" onClick={() => setAsk(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

function NoticeText({ text }: { text: string }) {
  const m = /(?:^|\.\s)([^.]*? was armed for you: \$[\d.,]+ a trade, \$[\d.,]+ a day)/.exec(text);
  if (!m) return <>{text}</>;
  const start = text.indexOf(m[1]!);
  return (
    <>
      {text.slice(0, start)}
      <strong>{m[1]}</strong>
      {text.slice(start + m[1]!.length)}
    </>
  );
}
