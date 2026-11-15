import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { riskReport, type RiskSettings } from "@/domain/risk-management";
import { readRiskManagement, saveRiskManagement } from "@/lib/risk-management.functions";
import { revertStrategyVersion } from "@/lib/back2future.functions";
import { cn } from "@/lib/utils";

type Form = {
  max_stake_usd: string;
  stop_loss_pct: string;
  trailing_stop_pct: string;
  trail_atr_mult: string;
  take_profit_pct: string;
  daily_cap_usd: string;
  max_open_positions: string;
  min_account_balance_usd: string;
};

const usd = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? "unknown" : `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`);
const pctOf = (v: number | null | undefined, digits = 2) => (v === null || v === undefined || !Number.isFinite(v) ? "unknown" : `${(v * 100).toFixed(digits)}%`);
const str = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
const parse = (s: string): number | null => (s.trim() === "" ? null : Number(s));

/**
 * Risk management: the risk of the holder's armed strategy, recalculated as
 * they edit. Every number is computed by `riskReport` from the settings and
 * facts read live (equity, fee tier, price, ATR, Kraken minimums). Saving goes
 * through the strategy's one save path as a new, reversible version.
 */
export function RiskManagementPanel() {
  const read = useServerFn(readRiskManagement);
  const save = useServerFn(saveRiskManagement);
  const revert = useServerFn(revertStrategyVersion);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["risk-management"], queryFn: () => read(), retry: false, refetchOnWindowFocus: false });
  const s = q.data?.strategy ?? null;
  const facts = q.data && "facts" in q.data ? q.data.facts : null;
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const formOf = (v: NonNullable<NonNullable<typeof s>["values"]>): Form => ({
    max_stake_usd: str(v.max_stake_usd),
    stop_loss_pct: str(v.stop_loss_pct),
    trailing_stop_pct: str(v.trailing_stop_pct),
    trail_atr_mult: str(v.trail_atr_mult),
    take_profit_pct: str(v.take_profit_pct),
    daily_cap_usd: str(v.daily_cap_usd),
    max_open_positions: str(v.max_open_positions),
    min_account_balance_usd: str(v.min_account_balance_usd),
  });

  useEffect(() => {
    if (s?.values) setForm(formOf(s.values));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.id, s?.values]);

  const settings: RiskSettings | null = useMemo(() => {
    if (!s?.values || !form) return null;
    return {
      stakeUsd: parse(form.max_stake_usd) ?? 0,
      stopLossPct: parse(form.stop_loss_pct),
      trailingStopPct: parse(form.trailing_stop_pct),
      trailMode: s.values.trail_mode,
      trailAtrMult: parse(form.trail_atr_mult),
      trailStartAfterR: s.values.trail_start_after_r,
      takeProfitPct: parse(form.take_profit_pct),
      slippageBps: s.values.slippage_bps,
      maxOpenPositions: parse(form.max_open_positions),
      dailyCapUsd: parse(form.daily_cap_usd) ?? 0,
      minAccountBalanceUsd: parse(form.min_account_balance_usd),
      entryMaker: s.values.entry_maker,
    };
  }, [s, form]);

  const report = useMemo(() => (settings && facts ? riskReport(settings, facts) : null), [settings, facts]);
  const invalid = form ? Object.entries(form).filter(([, v]) => v.trim() !== "" && !Number.isFinite(Number(v))).map(([k]) => k) : [];
  const dirty = !!(s?.values && form) && (
    parse(form.max_stake_usd) !== s.values.max_stake_usd || parse(form.stop_loss_pct) !== s.values.stop_loss_pct ||
    parse(form.trailing_stop_pct) !== s.values.trailing_stop_pct || parse(form.trail_atr_mult) !== s.values.trail_atr_mult ||
    parse(form.take_profit_pct) !== s.values.take_profit_pct || parse(form.daily_cap_usd) !== s.values.daily_cap_usd ||
    parse(form.max_open_positions) !== s.values.max_open_positions || parse(form.min_account_balance_usd) !== s.values.min_account_balance_usd);

  const onSave = async () => {
    if (!s || !form) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await save({
        data: {
          strategyId: s.id,
          values: {
            max_stake_usd: parse(form.max_stake_usd) ?? 0,
            stop_loss_pct: parse(form.stop_loss_pct),
            trailing_stop_pct: parse(form.trailing_stop_pct),
            trail_atr_mult: parse(form.trail_atr_mult),
            take_profit_pct: parse(form.take_profit_pct),
            daily_cap_usd: parse(form.daily_cap_usd) ?? 0,
            max_open_positions: parse(form.max_open_positions),
            min_account_balance_usd: parse(form.min_account_balance_usd),
          },
        },
      });
      if (r.ok) setMsg({ ok: true, text: r.version === null ? "Nothing changed." : `Saved as version ${r.version} of ${s.name}. Revert goes back one version.` });
      else setMsg({ ok: false, text: r.reason });
      void qc.invalidateQueries({ queryKey: ["risk-management"] });
      void qc.invalidateQueries({ queryKey: ["strategies"] });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? `Not saved: ${e.message}` : "Not saved. Nothing changed; try again." });
    } finally {
      setBusy(false);
    }
  };

  const onRevert = async () => {
    if (!s) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await revert({ data: { strategyId: s.id } });
      setMsg(r.ok ? { ok: true, text: `Reverted. The earlier settings are back as version ${r.version}.` } : { ok: false, text: r.reason });
      void qc.invalidateQueries({ queryKey: ["risk-management"] });
      void qc.invalidateQueries({ queryKey: ["strategies"] });
    } catch {
      setMsg({ ok: false, text: "Revert did not complete. Nothing changed." });
    } finally {
      setBusy(false);
    }
  };

  const field = (key: keyof Form, label: string, unit: string, hint?: string) => (
    <label className="flex flex-col text-xs">
      <span className="stencil text-ink-muted">{label}</span>
      <span className={cn("flex min-h-11 items-center border-2 bg-paper", invalid.includes(key) ? "border-tie" : "border-line", unit === "$" ? "px-3" : "px-2")}>
        {unit === "$" && <span className="font-mono text-base text-[#f5c518]">$</span>}
        <input
          inputMode="decimal"
          disabled={!s?.editable || busy}
          value={form?.[key] ?? ""}
          onChange={(e) => setForm((f) => (f ? { ...f, [key]: e.target.value } : f))}
          aria-label={label}
          className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 font-mono text-base disabled:opacity-60"
        />
        {unit !== "$" && <span className="font-mono">{unit}</span>}
      </span>
      {hint && <span className="mt-0.5 text-[10px] text-ink-muted">{hint}</span>}
    </label>
  );

  return (
    <section className="panel mt-4 p-4" aria-label="Risk management" id="risk-management">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">Risk management</h2>
        {s && <span className="stencil border-2 border-line px-2 py-0.5 text-[10px]">{s.paperOnly ? "PAPER" : "LIVE · real funds"} · {s.name}</span>}
      </div>
      {q.isLoading ? (
        <p className="mt-2 text-sm">Reading your armed strategy, your Kraken balance and today's prices.</p>
      ) : q.isError ? (
        <p className="mt-2 text-sm">Could not read the risk: {(q.error as Error).message}</p>
      ) : !s ? (
        <p className="mt-2 text-sm">No strategy is armed, so there is no risk to calculate. Arm one with Go live or Go paper on its Strategy page.</p>
      ) : !s.values || !report || !facts ? (
        <p className="mt-2 text-sm">The armed strategy has no rules to calculate from.</p>
      ) : (
        <>
          <p className="mt-1 max-w-3xl text-sm">
            The risk of your armed strategy's current settings, recalculated as you type. Fees are {facts.feeSource === "kraken_tier" ? "your real Kraken tier" : "Kraken's published estimate (your tier could not be read)"}: taker {pctOf(facts.takerRate)}{facts.makerRate !== null ? `, maker ${pctOf(facts.makerRate)}` : ""}. Account balance {usd(facts.equityUsd)}{facts.equityNote ? ` (${facts.equityNote})` : ""}. Read {new Date(facts.readAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.
          </p>
          {!s.editable && <p className="mt-1 text-xs">This strategy's settings are edited on its own Strategy page; the numbers here are read-only.</p>}
          {s.editable && !s.sameEverywhere && <p className="mt-1 text-xs">Your coins have different values; this shows the first coin's, and saving applies these values to every coin.</p>}

          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {field("max_stake_usd", "Per Trade Amount in USD", "$")}
            {field("stop_loss_pct", "Stop-loss", "% of trade", "Required")}
            {s.values.trail_mode === "atr" ? field("trail_atr_mult", "Trailing (x ATR)", "x ATR(14)", "Required") : field("trailing_stop_pct", "Trailing stop", "% of trade", "Required")}
            {field("take_profit_pct", "Take-profit", "%", "Blank = none")}
            {field("daily_cap_usd", "Daily cap", "$")}
            {field("max_open_positions", "Max open positions", "", "Blank = set by the risk budget")}
            {field("min_account_balance_usd", "Minimum balance", "$", "Blank = $10 or 30% of the balance")}
          </div>

          <dl className="mt-4 grid grid-cols-1 gap-x-6 gap-y-1 font-mono text-xs sm:grid-cols-2">
            <Row k="Per Trade Amount in USD" v={`${usd(report.stakeUsd)}${report.assets.length > 0 ? ` (${report.assets.map((a) => `${a.asset} ${a.qty === null ? "size unknown" : a.qty.toPrecision(3)}`).join(", ")})` : ""}`} />
            <Row k="Stop distance" v={report.governingStopPct === null ? "none" : `${report.governingStopPct}% = ${usd(report.stopUsd)} a trade`} />
            <Row
              k="Trailing distance"
              v={
                s.values.trail_mode === "atr"
                  ? report.assets.map((a) => `${a.asset} ${a.trailPct === null ? "unknown" : `${a.trailPct}% = ${usd(a.trailUsd)} (ATR ${usd(a.atrUsd)})`}`).join("; ") + ` at today's ATR(14), ${s.intervalMinutes >= 1440 ? "daily" : `${s.intervalMinutes}-minute`} candles`
                  : report.trailing.pct === null ? "none" : `${report.trailing.pct}% = ${usd(report.trailing.usd)} a trade`
              }
            />
            <Row k="Trailing starts" v={report.trailing.startsAfterR ? `after +1R (+${usd(report.trailing.oneRUsd)}; ${report.assets.map((a) => `${a.asset} at ${usd(a.oneRPriceUsd)}`).join(", ")})` : "at entry"} />
            <Row k="Take-profit" v={report.takeProfit.pct === null ? "none (exits by stop or trail)" : `${report.takeProfit.pct}% = ${usd(report.takeProfit.grossUsd)} gross, ${usd(report.takeProfit.netUsd)} after fees`} />
            <Row k="Fees per round trip" v={`${usd(report.feesRoundTripUsd)} (entry ${pctOf(report.entryRate)}, exit ${pctOf(report.exitRate)})`} />
            <Row k="Worst-case loss per trade" v={`${usd(report.worstLossUsd)} = ${pctOf(report.worstLossShareOfAccount)} of the account (stop, ${s.values.slippage_bps} bp slippage and fees)`} strong />
            <Row k="Reward:risk after fees" v={report.rewardRisk === null ? "n/a (no take-profit)" : `${report.rewardRisk}:1`} />
            <Row k="Max open positions" v={report.maxOpen === null ? "unknown (balance unknown)" : `${report.maxOpen}${report.maxOpenSource === "risk_budget" ? " (set by the risk budget)" : ""}`} />
            <Row k="Total capital at risk" v={report.totalAtRiskUsd === null ? "unknown" : `${usd(report.totalAtRiskUsd)} worst case, ${usd(report.totalCapitalUsd)} deployed`} strong />
            <Row k="Already at risk (open)" v={usd(facts.openWorstUsd)} />
            <Row k="Daily cap" v={`${usd(report.dailyCapUsd)} (${report.tradesPerDay} trade${report.tradesPerDay === 1 ? "" : "s"} a day at this stake)`} />
            <Row k="Minimum-balance floor" v={`${usd(report.floorUsd)}${report.floorIsDefault ? " (default)" : ""}`} />
            <Row k="Account-loss limit (8.5%)" v={report.accountLossLimitUsd === null ? "unknown" : `${usd(report.accountLossLimitUsd)}: ${report.withinAccountLossLimit === null ? "unknown" : report.withinAccountLossLimit ? "total at risk is within it" : "total at risk exceeds it"}`} strong={report.withinAccountLossLimit === false} />
            <Row k="Losses in a row to the floor" v={report.lossesToFloor === null ? "unknown" : `${report.lossesToFloor}${report.lossesToLimit !== null ? ` (${report.lossesToLimit} to the 8.5% limit)` : ""}`} />
          </dl>

          {report.assets.length > 0 && (
            <p className="mt-2 font-mono text-[11px] text-ink-muted">
              Kraken minimum with the fee buffer: {report.assets.map((a) => `${a.asset} ${usd(a.minOrderUsd)} ${a.clearsMinimum === null ? "(not read)" : a.clearsMinimum ? "clears" : "SHORT"}`).join(" · ")}
            </p>
          )}

          {report.problems.length > 0 && (
            <ul className="mt-2 border-2 border-tie p-2 font-mono text-xs text-tie">
              {report.problems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          )}

          {s.editable && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button type="button" disabled={busy || !dirty || invalid.length > 0 || report.problems.length > 0} onClick={() => void onSave()} className="stencil min-h-11 border-2 border-line bg-lime px-3 disabled:opacity-50">
                {busy ? "Saving" : "Save as a new version"}
              </button>
              <button type="button" disabled={busy || !dirty} onClick={() => { setMsg(null); if (s.values) setForm(formOf(s.values)); }} className="stencil min-h-11 border-2 border-line bg-paper px-3 disabled:opacity-50">
                Undo edits
              </button>
              <button type="button" disabled={busy} onClick={() => void onRevert()} className="stencil min-h-11 border-2 border-line bg-paper px-3 disabled:opacity-50">
                Revert to previous version
              </button>
              <span className="text-[11px] text-ink-muted">The server re-checks Kraken's minimums, both stops, the daily cap and the take-profit before saving.</span>
            </div>
          )}
          {msg && <p role="status" className={cn("mt-2 border-2 p-2 font-mono text-xs", msg.ok ? "border-line" : "border-tie text-tie")}>{msg.text}</p>}
        </>
      )}
    </section>
  );
}

function Row({ k, v, strong }: { k: string; v: string; strong?: boolean }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-2 border-b border-line-soft py-0.5">
      <dt className="text-ink-muted">{k}</dt>
      <dd className={cn("text-right break-words", strong && "font-bold")}>{v}</dd>
    </div>
  );
}
