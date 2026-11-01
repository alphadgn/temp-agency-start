import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { SWEEP_STRATEGY_LABEL, type ChangeLine, type SweepStrategy } from "@/domain/back2future";
import { applySweep, getSweepPanel, previewSweepApply, revertStrategyVersion } from "@/lib/back2future.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";

const BTN = "stencil min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs hard-sm disabled:opacity-50";
const money = (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`;
const pct = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 1000) / 10}%`);

interface Pending {
  readonly backtestId: string;
  readonly mode: "live" | "paper";
  readonly label: string;
}

/**
 * "Back 2 the Future": the walk-forward sweep for one Kraken spot strategy.
 * Apply live is enabled only for a configuration that passed the
 * profitability gate; anything else can go to paper only, as a copy that can
 * never trade real funds.
 */
export function Back2TheFuturePanel({ strategy }: { strategy: SweepStrategy }) {
  const queryClient = useQueryClient();
  const read = useServerFn(getSweepPanel);
  const preview = useServerFn(previewSweepApply);
  const apply = useServerFn(applySweep);
  const revert = useServerFn(revertStrategyVersion);
  const key = ["back2future", strategy] as const;
  const q = useQuery({ queryKey: key, queryFn: () => read({ data: { strategy } }), staleTime: 60_000 });
  const [target, setTarget] = useState<string>("");
  const [pending, setPending] = useState<Pending | null>(null);
  const [changes, setChanges] = useState<ChangeLine[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const panel = q.data?.panel;
  const targets = q.data?.targets ?? [];
  const chosen = targets.find((t) => t.id === target) ?? targets.find((t) => t.armed && !t.paperOnly) ?? targets.find((t) => !t.paperOnly) ?? targets[0] ?? null;

  async function open(p: Pending) {
    if (!chosen) return;
    setMessage(null);
    setChanges(null);
    setPending(p);
    const r = await preview({ data: { backtestId: p.backtestId, strategyId: chosen.id, mode: p.mode } });
    if (r.ok) setChanges(r.changes);
    else {
      setPending(null);
      setMessage(r.reason);
    }
  }

  async function confirm() {
    if (!pending || !chosen) return;
    setBusy(true);
    try {
      const r = await apply({ data: { backtestId: pending.backtestId, strategyId: chosen.id, mode: pending.mode } });
      setMessage(r.ok ? (pending.mode === "live" ? `Saved as version ${r.version} of "${chosen.name}". Revert to previous is below.` : `Saved a paper-only copy (version ${r.version}). It is unarmed: press Go paper on it to run it.`) : r.reason);
      await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: STRATEGIES_KEY })]);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "the change failed");
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function onRevert() {
    if (!chosen) return;
    setBusy(true);
    try {
      const r = await revert({ data: { strategyId: chosen.id } });
      setMessage(r.ok ? `Reverted "${chosen.name}": the previous settings are back, saved as version ${r.version}.` : r.reason);
      await Promise.all([queryClient.invalidateQueries({ queryKey: key }), queryClient.invalidateQueries({ queryKey: STRATEGIES_KEY })]);
    } finally {
      setBusy(false);
    }
  }

  const rows = panel?.rows ?? [];
  // Default: the picker's current pick plus the top 3; "Show all" lists the rest.
  const pickRow = rows.find((r) => r.id === panel?.currentPick?.id);
  const shown = showAll ? rows : [...(pickRow ? [pickRow] : []), ...rows.filter((r) => r.id !== pickRow?.id).slice(0, 3)];

  return (
    <section className="panel mt-6 p-4" aria-labelledby={`b2f-${strategy}`}>
      <h2 id={`b2f-${strategy}`} className="text-xl">Back 2 the Future: {SWEEP_STRATEGY_LABEL[strategy]}</h2>
      <details className="mt-1 max-w-3xl text-sm text-ink-muted">
        <summary className="stencil cursor-pointer text-xs">More</summary>
        <p className="mt-1">
          Backtest, not a forecast. Each configuration is this strategy's own entry signals replayed on Kraken 1-minute data with 0.80% taker / 0.40% maker fees and 25 bps slippage, scored only on data the picker had not seen (12-month train, 3-month test). Apply live needs a pass on the profitability gate.
        </p>
      </details>
      {q.isLoading && <p className="mt-3 font-mono text-xs">Loading the sweep.</p>}
      {q.isError && <p className="mt-3 font-mono text-xs">The sweep could not be read: {(q.error as Error).message}</p>}
      {panel && !panel.available && <p className="mt-3 font-mono text-xs">No sweep has been run for this strategy yet.</p>}
      {panel && panel.available && (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-xs sm:grid-cols-4">
            <dt className="text-ink-muted">Configurations tested</dt><dd>{panel.tested.toLocaleString("en-US")}</dd>
            <dt className="text-ink-muted">Passed the gate</dt><dd>{panel.passing === 0 ? "none" : panel.passing}</dd>
            <dt className="text-ink-muted">Picker, out of sample</dt>
            <dd>{panel.picker ? `${money(panel.picker.netPnlUsd)} · PF ${panel.picker.profitFactor ?? "n/a"} · ${panel.picker.trades} trades · ${panel.picker.passes ? "PASS" : "FAIL"}` : "n/a"}</dd>
            <dt className="text-ink-muted">Run</dt><dd>{panel.computedAt ? new Date(panel.computedAt).toLocaleDateString() : "n/a"}</dd>
          </dl>
          <p className="mt-2 font-mono text-xs">
            <span className="stencil">Picker's current pick:</span>{" "}
            {panel.currentPick ? `${panel.currentPick.label} (trained from ${panel.currentPick.trainFrom}: ${money(panel.currentPick.trainNetUsd)} over ${panel.currentPick.trainTrades} trades)` : "none: no configuration had 20 trades in the last 12 months"}
          </p>

          {targets.length > 0 ? (
            <div className="mt-3 flex flex-wrap items-center gap-2 font-mono text-xs">
              <label htmlFor={`b2f-target-${strategy}`} className="stencil">Apply to</label>
              <select id={`b2f-target-${strategy}`} className="border-2 border-line bg-paper px-2 py-1" value={chosen?.id ?? ""} onChange={(e) => setTarget(e.target.value)}>
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>{t.label}{t.paperOnly && !/paper/i.test(t.label) ? " (paper only)" : ""}</option>
                ))}
              </select>
              {chosen && chosen.versions >= 2 && (
                <button type="button" className={BTN} disabled={busy} onClick={onRevert}>Revert to previous</button>
              )}
            </div>
          ) : (
            <p className="mt-3 font-mono text-xs">You have no Re-entry strategy to apply a configuration to.</p>
          )}
          {message && <p role="status" className="mt-2 border-2 border-line p-2 font-mono text-xs">{message}</p>}

          <ul className="mt-3 grid gap-3">
            {shown.map((r) => {
              const isPick = panel.currentPick?.id === r.id;
              const liveOk = r.gate.pass && r.blockers.length === 0;
              const paperOk = r.blockers.length === 0;
              return (
                <li key={r.id} className="border-2 border-line p-3 font-mono text-xs">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="break-words">{r.label}{isPick && <span className="stencil ml-2 border-2 border-line px-1">Picker's pick</span>}</span>
                    <span className={`stencil border-2 border-line px-2 py-0.5 ${r.gate.pass ? "bg-on text-paper" : "bg-tie text-paper"}`}>{r.gate.pass ? "PASS" : "FAIL"}</span>
                  </div>
                  <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 sm:grid-cols-4">
                    <dt className="text-ink-muted">Out-of-sample net</dt><dd>{money(r.oos.netPnlUsd)}</dd>
                    <dt className="text-ink-muted">Profit factor</dt><dd>{r.oos.profitFactor ?? "n/a"}</dd>
                    <dt className="text-ink-muted">Win rate</dt><dd>{pct(r.oos.winRate)}</dd>
                    <dt className="text-ink-muted">Trades</dt><dd>{r.oos.trades}</dd>
                    <dt className="text-ink-muted">Max drawdown</dt><dd>{money(r.oos.maxDrawdownUsd)}</dd>
                    <dt className="text-ink-muted">90-day loss chance</dt><dd>{pct(r.oos.pLoss90)}</dd>
                    <dt className="text-ink-muted">Positive windows</dt><dd>{r.oos.positiveWindows} of {r.oos.windows}</dd>
                    <dt className="text-ink-muted">Missed maker fills</dt><dd>{r.missedEntries}</dd>
                  </dl>
                  {!r.gate.pass && <p className="mt-2 break-words">Fails: {r.gate.reasons.join("; ")}.</p>}
                  {r.blockers.length > 0 && <p className="mt-1 break-words text-ink-muted">Cannot be applied: the desk does not run {r.blockers.join("; ")}.</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={BTN} disabled={!liveOk || !chosen || chosen.paperOnly || busy} onClick={() => open({ backtestId: r.id, mode: "live", label: r.label })}
                      title={liveOk ? undefined : r.gate.pass ? "The desk cannot run this configuration" : "Only configurations that pass the gate can go live"}>
                      Apply live
                    </button>
                    <button type="button" className={BTN} disabled={!paperOk || !chosen || busy} onClick={() => open({ backtestId: r.id, mode: "paper", label: r.label })}>
                      Apply to paper
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length > shown.length || showAll ? (
            <button type="button" className={`${BTN} mt-3`} onClick={() => setShowAll((v) => !v)}>{showAll ? "Show the pick and top 3" : `Show all ${rows.length} listed`}</button>
          ) : null}
        </>
      )}

      <AlertDialog open={pending !== null} onOpenChange={(o) => { if (!o && !busy) setPending(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{pending?.mode === "live" ? "Apply live: real funds" : "Apply to paper"}</AlertDialogTitle>
            <AlertDialogDescription>
              {pending?.mode === "live"
                ? `This changes "${chosen?.name ?? ""}" for every rule. It is saved as a new version, logged on your record, and Revert to previous brings the old settings back.`
                : `This saves a paper-only copy of "${chosen?.name ?? ""}" with these settings. It can never trade real funds.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <p className="font-mono text-xs break-words">{pending?.label}</p>
          {changes === null ? (
            <p className="font-mono text-xs">Checking Kraken's minimums and the stop rule.</p>
          ) : (
            <table className="w-full font-mono text-xs">
              <thead><tr><th className="text-left">Setting</th><th className="text-left">Now</th><th className="text-left">After</th></tr></thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.label} className={c.from === c.to ? "text-ink-muted" : ""}><td>{c.label}</td><td>{c.from}</td><td>{c.to}</td></tr>
                ))}
              </tbody>
            </table>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={BTN} disabled={busy} onClick={() => setPending(null)}>Cancel</button>
            <button type="button" className={BTN} disabled={busy || changes === null} onClick={confirm}>{busy ? "Saving." : pending?.mode === "live" ? "Apply live" : "Apply to paper"}</button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
