import { useState } from "react";
import { StrategyLink } from "@/components/StrategyLink";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { getTradingControl, setAutomatic, setTradingState } from "@/lib/trading.functions";
import { listAssignments, standDown } from "@/lib/assignments.functions";
import { DESK_TITLE } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { cn } from "@/lib/utils";

/**
 * The holder's kill switch and the trade mode (Manual or Automatic), on every
 * signed-in page: one button in the header (`TradingControlButton`) opens this
 * window under it. Manual: each trade waits for the holder in a window.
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

const STATE_TONE: Record<State, string> = {
  running: "bg-lime",
  paused: "bg-amber",
  stopped: "bg-tie text-background",
};

/**
 * The one header button. Phones show the state only; wider screens add the
 * trade mode. It reads the same query as the window it opens.
 */
export function TradingControlButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const read = useServerFn(getTradingControl);
  const { data: c } = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => read({ data: undefined }),
    refetchInterval: 30_000,
  });
  if (!c) return null;
  const mode = c.automatic ? "Automatic" : "Manual";
  return (
    <button
      type="button"
      data-trading-control
      onClick={onToggle}
      aria-haspopup="dialog"
      aria-expanded={open}
      aria-label={`Trading controls: ${LABEL[c.state]}, ${mode}`}
      title={`${LABEL[c.state]} since ${when(c.changedAtIso)}`}
      className={cn(
        "trading-control-button stencil inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border-2 border-line px-2 py-2 text-[10px] sm:px-3 sm:text-xs",
        STATE_TONE[c.state],
      )}
    >
      <span aria-hidden className="inline-block h-1.5 w-1.5 bg-current" />
      {LABEL[c.state]}
      <span className="hidden sm:inline">· {mode}</span>
      <span aria-hidden>{open ? "\u25B4" : "\u25BE"}</span>
    </button>
  );
}

export function TradingControl({ open, onClose }: { open: boolean; onClose: () => void }) {
  const read = useServerFn(getTradingControl);
  const writeState = useServerFn(setTradingState);
  const writeAuto = useServerFn(setAutomatic);
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ["trading-control"],
    queryFn: () => read({ data: undefined }),
    refetchInterval: 30_000,
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmAuto, setConfirmAuto] = useState(false);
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

  const toggleAuto = async (on: boolean, notices?: boolean, agreed?: boolean) => {
    setBusy(true);
    setNotice(null);
    try {
      const r = await writeAuto({ data: { automatic: on, notices, agreed } });
      setNotice(r.detail);
      refreshAll();
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "That did not complete.");
    } finally {
      setBusy(false);
      setConfirmAuto(false);
    }
  };

  if (!c || !open) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 top-full z-40">
      <div className="mx-auto flex max-w-6xl justify-end px-4">
    <div
      data-trading-control
      role="dialog"
      aria-label="Trading controls"
      className="trading-control-panel pointer-events-auto mt-1 max-h-[calc(100dvh-5rem)] w-full max-w-sm overflow-y-auto border-2 border-line bg-sunk p-3 hard-sm"
    >
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="stencil text-[10px]">Trading controls</p>
          <button type="button" onClick={onClose} className="stencil border-2 border-line bg-paper px-2 py-1 text-[10px]">
            Close
          </button>
        </div>
        <div className="trading-controls-row flex flex-wrap items-center gap-1.5">
          <span
            title={`${LABEL[c.state]} since ${when(c.changedAtIso)}`}
            className={cn(
              CHIP,
              "trading-state-current gap-1.5",
              STATE_TONE[c.state],
            )}
          >
            <span aria-hidden className="inline-block h-1.5 w-1.5 bg-current" />
            {LABEL[c.state]}
          </span>

          {(["running", "paused", "stopped"] as const)
            .filter((s) => s !== c.state)
            .map((s) => (
              <button
                key={s}
                type="button"
                disabled={busy}
                onClick={() => {
                  if (s === "stopped") return setStopStep("ask");
                  setStopStep("closed");
                  void change(s);
                }}
                title={s === "stopped" ? "Stop all trading, or pick jobs to stop" : undefined}
                className={cn(CHIP, "trading-state-action bg-paper disabled:opacity-50")}
              >
                {s === "running" ? "Resume" : s === "paused" ? "Pause" : "Stop"}
              </button>
            ))}

          <span className="mx-1 hidden h-5 w-[2px] bg-line sm:inline-block" aria-hidden />

          <div role="radiogroup" aria-label="Trade mode" className="flex">
            {(
              [
                [false, "Manual", "Request per trade: a window asks you to accept each one"],
                [true, "Automatic", "Your TEMPs trade autonomously inside your caps"],
              ] as const
            ).map(([auto, label, hint]) => (
              <button
                key={label}
                type="button"
                role="radio"
                aria-checked={c.automatic === auto}
                title={hint}
                disabled={busy}
                onClick={() => {
                  if (c.automatic === auto) return;
                  if (auto) setConfirmAuto(true);
                  else void toggleAuto(false);
                }}
                className={cn(
                  CHIP,
                  "disabled:opacity-50 [&+&]:border-l-0",
                  c.automatic !== auto
                    ? "bg-paper"
                    : auto
                      ? "auto-glow relative z-10 border-[#1f8f4e] bg-[#3ddc84] text-[#0b2a17]"
                      : "bg-lime",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {c.automatic && (
            <label className="trade-email ml-1 flex min-h-11 items-center gap-1.5 font-mono text-[10px] sm:min-h-7">
              <input
                type="checkbox"
                checked={c.automaticNotices}
                disabled={busy}
                onChange={(e) => void toggleAuto(true, e.target.checked)}
              />
              email me each trade
            </label>
          )}
        </div>
      </div>

      {stopStep !== "closed" && (
        <div className="mt-3">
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
                    <Link to="/hire" className="underline" onClick={() => { setStopStep("closed"); onClose(); }}>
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

      {confirmAuto && (
        <div className="mt-3">
          <div
            className="border-2 border-line bg-paper p-3 hard-sm"
            role="alertdialog"
            aria-label="Switch Automatic on"
          >
            <p className="text-sm">
              Automatic is switched on in one place: Go live on a strategy. That one dialog lists every
              agreement (live funds, autonomous placement, automatic exits, venue terms) and the caps
              as numbers, then switches everything together. Nothing is switched on from here.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <StrategyLink
                onClick={() => { setConfirmAuto(false); onClose(); }}
                className="stencil flex min-h-11 items-center border-2 border-line bg-amber px-3 py-1"
              >
                Open Strategy: Go live
              </StrategyLink>
              <button
                type="button"
                onClick={() => setConfirmAuto(false)}
                className="stencil min-h-11 border-2 border-line bg-paper px-3 py-1"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {notice && (
        <p className="mt-3 font-mono text-xs" role="status">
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
      </div>
    </div>
  );
}

/** The part of a notice that says which strategy was armed, and its limits, in bold. */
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
