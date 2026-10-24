import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { VenueSurface } from "@/components/VenueSurface";
import { useAuth } from "@/lib/auth";
import { StatsTable } from "@/components/ProbabilityPanel";
import { Term } from "@/components/Term";
import { EVENT_EDGE_DEFAULTS, type EventEdgeParams } from "@/domain/kalshi-event-edge";
import {
  compareStrategies,
  readEventEdgeBacktest,
  readEventEdgeSettings,
  saveEventEdgeSettings,
  scanEventEdgeNow,
} from "@/lib/event-edge.functions";

const pct = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${(v * 100).toFixed(1)}%`);
const usd = (v: number | null | undefined) => (v === null || v === undefined ? "n/a" : `${v < 0 ? "-" : ""}$${Math.abs(v).toFixed(2)}`);
const cents = (v: number | null) => (v === null ? "none" : `${Math.round(v * 100)}c`);
const day = (ms: number | string | null) => (ms === null ? "unknown" : new Date(ms).toISOString().slice(0, 10));

const FIELDS: { key: keyof EventEdgeParams; label: string; unit: string; min: number; max: number; step: number }[] = [
  { key: "edge_floor_pts", label: "Edge floor after fees and slippage", unit: "points", min: 1, max: 50, step: 0.5 },
  { key: "kelly_fraction", label: "Kelly fraction", unit: "of full Kelly", min: 0.05, max: 0.5, step: 0.05 },
  { key: "bankroll_usd", label: "Bankroll for Kelly", unit: "$", min: 10, max: 1_000_000, step: 1 },
  { key: "max_stake_usd", label: "Most per trade", unit: "$", min: 1, max: 1000, step: 1 },
  { key: "daily_cap_usd", label: "Daily cap", unit: "$", min: 1, max: 10_000, step: 1 },
  { key: "min_hours_left", label: "Fewest hours to the close", unit: "h", min: 0.25, max: 48, step: 0.25 },
  { key: "max_hours_left", label: "Most hours to the close", unit: "h", min: 0.5, max: 72, step: 0.5 },
  { key: "vol_lookback_hours", label: "Volatility lookback", unit: "h", min: 24, max: 720, step: 1 },
  { key: "min_price_cents", label: "Cheapest contract", unit: "c", min: 1, max: 50, step: 1 },
  { key: "max_price_cents", label: "Dearest contract", unit: "c", min: 50, max: 99, step: 1 },
  { key: "max_spread_cents", label: "Widest spread", unit: "c", min: 1, max: 50, step: 1 },
  { key: "slippage_cents", label: "Slippage allowance", unit: "c per contract", min: 0, max: 10, step: 0.5 },
  { key: "stop_loss_pct", label: "App-managed stop (sells YES; max loss = cost)", unit: "% below entry", min: 1, max: 90, step: 1 },
  { key: "backtest_lead_hours", label: "Backtest entry before the close", unit: "h", min: 1, max: 24, step: 1 },
];

/** Kalshi Event Edge on the Kalshi · Prediction markets page. Evidence only: no order path is switched on. */
export function EventEdgePanel() {
  const qc = useQueryClient();
  const readSettings = useServerFn(readEventEdgeSettings);
  const save = useServerFn(saveEventEdgeSettings);
  const scan = useServerFn(scanEventEdgeNow);
  const bt = useServerFn(readEventEdgeBacktest);
  const cmp = useServerFn(compareStrategies);
  const { user, ready } = useAuth();
  const s = useQuery({ queryKey: ["event-edge-settings"], queryFn: () => readSettings(), enabled: ready && !!user });
  const sc = useQuery({ queryKey: ["event-edge-scan", s.data?.updatedAt ?? null], queryFn: () => scan(), enabled: s.isSuccess, refetchInterval: 5 * 60_000, staleTime: 60_000 });
  const b = useQuery({ queryKey: ["event-edge-backtest", s.data?.updatedAt ?? null], queryFn: () => bt(), enabled: s.isSuccess, staleTime: 15 * 60_000 });
  const c = useQuery({ queryKey: ["strategy-compare", b.data ? 1 : 0], queryFn: () => cmp(), enabled: b.isSuccess, staleTime: 15 * 60_000 });
  const [draft, setDraft] = useState<Partial<Record<keyof EventEdgeParams, string>>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const p = s.data?.params ?? EVENT_EDGE_DEFAULTS;

  async function onSave() {
    const params: Record<string, number> = {};
    for (const f of FIELDS) params[f.key] = Number(draft[f.key] ?? p[f.key]);
    const r = await save({ data: { params } });
    setMsg(r.ok ? "Saved. The scanner and backtest use the new settings." : r.error);
    if (r.ok) {
      setDraft({});
      await qc.invalidateQueries({ queryKey: ["event-edge-settings"] });
    }
  }

  const rep = b.data?.ok ? b.data.report : null;
  return (
    <VenueSurface venue="kalshi" className="panel mt-6 p-4">
      <h2 className="text-base">Kalshi Event Edge</h2>
      <p className="mt-1 max-w-3xl text-sm">
        Bitcoin, Ether and Solana threshold contracts ("above $X at 5pm"). The model prices each one from the Kraken price and realised volatility with the terminal
        lognormal formula, N(d2), subtracts Kalshi's published taker fee (7% of price x (1 - price) per contract, rounded up to $0.0001) and a slippage allowance, and buys
        the side whose probability beats its all-in cost by the edge floor. The stake is a capped fraction of <Term name="Kelly">Kelly</Term>. A contract can lose at most
        what it cost. Implied volatility is not used yet: Deribit has no Solana options, and stored Deribit snapshots do not reach back far enough to backtest it.
      </p>
      <p className="mt-2 max-w-3xl text-sm">
        <span className="stencil">Stops:</span> Kalshi's order API for event contracts has no stop or trigger order (only limit orders that fill-or-kill, rest or cancel). A stop
        here would be app-managed: checked every minute and sold with an immediate-or-cancel reduce-only order, which can fill lower than the stop or not at all in a fast
        market. The default holds to settlement.
      </p>
      <p className="mt-2 max-w-3xl border-2 border-line bg-paper p-2 text-sm">
        <span className="stencil">Go live: off.</span> Event Edge does not place Kalshi orders yet. Live orders need the same decision step every other venue uses (re-price,
        caps, funds) and Kalshi order reconciliation. Until those exist this page is evidence only: the live scanner and the settled-contract backtest.
      </p>

      <h3 className="mt-4 text-sm">Settings</h3>
      {s.error && <p className="mt-1 font-mono text-xs text-tie">Your saved settings could not be read ({s.error instanceof Error ? s.error.message : "error"}); showing the defaults.</p>}
      <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {FIELDS.map((f) => (
          <label key={f.key} className="block font-mono text-xs">
            <span className="text-ink-muted">{f.label} ({f.unit}, {f.min}-{f.max})</span>
            <input
              type="number"
              inputMode="decimal"
              min={f.min}
              max={f.max}
              step={f.step}
              value={draft[f.key] ?? String(p[f.key])}
              onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
              className="mt-1 block min-h-11 w-full border-2 border-line bg-paper px-2"
            />
          </label>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void onSave()} className="stencil min-h-11 border-2 border-line bg-paper px-3">Save settings</button>
        {msg && <span className="font-mono text-xs">{msg}</span>}
      </div>

      <h3 className="mt-5 text-sm">Right now</h3>
      {sc.isLoading && <p className="mt-1 font-mono text-xs text-ink-muted">Reading open Kalshi markets.</p>}
      {sc.data && !sc.data.ok && <p className="mt-1 font-mono text-xs text-tie">{sc.data.error}</p>}
      {sc.data?.ok && (
        <>
          <p className="mt-1 font-mono text-xs text-ink-muted">
            {sc.data.scan.marketsSeen} open markets closing in {p.min_hours_left}-{p.max_hours_left}h, read {new Date(sc.data.scan.at).toLocaleTimeString()}.{" "}
            {sc.data.scan.inputs.map((i) => `${i.asset} ${i.spot === null ? "spot unknown" : `$${i.spot.toLocaleString()}`}, vol ${i.sigma === null ? "unknown" : pct(i.sigma)}`).join(" · ")}
          </p>
          <div className="overflow-x-auto">
            <table className="mt-2 w-full min-w-[40rem] font-mono text-[11px]">
              <thead>
                <tr className="border-b-2 border-line text-left text-ink-muted">
                  <th className="py-1 pr-2 font-normal">Market</th>
                  <th className="py-1 pr-2 font-normal">Hours</th>
                  <th className="py-1 pr-2 font-normal">Bid / ask (yes)</th>
                  <th className="py-1 pr-2 font-normal">Model yes</th>
                  <th className="py-1 pr-2 font-normal"><Term name="Edge / EV">Edge</Term> after costs</th>
                  <th className="py-1 font-normal">Decision</th>
                </tr>
              </thead>
              <tbody>
                {sc.data.scan.rows.map((r) => (
                  <tr key={r.ticker} className="border-b border-line-soft align-top">
                    <td className="py-1 pr-2">{r.title}</td>
                    <td className="py-1 pr-2 tabular-nums">{r.hoursLeft}</td>
                    <td className="py-1 pr-2 tabular-nums">{cents(r.yesBid)} / {cents(r.yesAsk)}</td>
                    <td className="py-1 pr-2 tabular-nums">{pct(r.decision.pYes)}</td>
                    <td className="py-1 pr-2 tabular-nums">{r.decision.edgePts === null ? "n/a" : `${r.decision.edgePts} pts`}</td>
                    <td className="py-1">
                      {r.decision.action === "stand_aside"
                        ? `Stand aside: ${r.decision.reason}`
                        : `Would buy ${r.decision.contracts} ${r.decision.action === "buy_yes" ? "YES" : "NO"} at ${cents(r.decision.price)} ($${r.decision.costUsd.toFixed(2)} with fee)`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {sc.data.scan.rows.length === 0 && <p className="mt-1 font-mono text-xs text-ink-muted">No open market in the window.</p>}
        </>
      )}

      <h3 className="mt-5 text-sm">Backtest on settled contracts</h3>
      {b.isLoading && <p className="mt-1 font-mono text-xs text-ink-muted">Replaying settled markets.</p>}
      {b.data && !b.data.ok && <p className="mt-1 font-mono text-xs text-tie">{b.data.error}</p>}
      {rep && (
        <>
          <p className="mt-1 font-mono text-xs text-ink-muted">
            Stored settled markets:{" "}
            {rep.coverage.map((cv) => `${cv.asset} ${cv.markets.toLocaleString()}${cv.from ? ` from ${day(cv.from)} to ${day(cv.to)}` : ""}${cv.complete ? " (back to the first listed day)" : " (still filling)"}`).join(" · ")}.
            Each day keeps up to 8 strikes within 3% of the price 24 hours before the 5pm ET close (chosen without knowing the result), with Kalshi's hourly bid and ask.
            Entry {rep.params.backtest_lead_hours}h before the close at that hour's ask; spot and volatility only from candles that had already closed.
          </p>
          <StatsTable rows={[["All", rep.summary.stats], ...Object.entries(rep.summary.byAsset)]} />
          <p className="mt-2 font-mono text-xs">
            Priced {rep.summary.priced.toLocaleString()} of {rep.summary.markets.toLocaleString()} markets. <Term name="Calibration">Brier score</Term> (lower is better): model{" "}
            {rep.summary.brierModel ?? "n/a"}, Kalshi mid-price {rep.summary.brierMarket ?? "n/a"}.{" "}
            {rep.summary.brierModel !== null && rep.summary.brierMarket !== null && (rep.summary.brierModel > rep.summary.brierMarket ? "The market priced these better than the model." : "The model priced these at least as well as the market.")}
            {rep.summary.stops > 0 ? ` ${rep.summary.stops} trades exited at the stop.` : ""}
          </p>
          <p className="mt-1 font-mono text-[11px] text-ink-muted">
            Stood aside: {Object.entries(rep.summary.standAside).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([k, v]) => `${k} (${v})`).join(", ") || "never"}.
            Past results on {rep.summary.stats.trades} trades; not a forecast or a guarantee.
          </p>
        </>
      )}

      <h3 className="mt-5 text-sm">How it compares</h3>
      <p className="mt-1 font-mono text-[11px] text-ink-muted">
        Each strategy's latest backtest with its default or saved settings. Different markets, periods and stakes: compare expectancy and profit factor, not totals. P(loss 90 d) is the Monte Carlo share of 5,000 resamples that lost money over 90 days.
      </p>
      {c.data && c.data.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="mt-2 w-full min-w-[44rem] font-mono text-[11px]">
            <thead>
              <tr className="border-b-2 border-line text-left text-ink-muted">
                <th className="py-1 pr-2 font-normal">Strategy</th>
                <th className="py-1 pr-2 font-normal">Trades (n)</th>
                <th className="py-1 pr-2 font-normal">Win rate</th>
                <th className="py-1 pr-2 font-normal">Expectancy</th>
                <th className="py-1 pr-2 font-normal">PF</th>
                <th className="py-1 pr-2 font-normal">Max DD</th>
                <th className="py-1 pr-2 font-normal">P(loss 90 d)</th>
                <th className="py-1 font-normal">Period</th>
              </tr>
            </thead>
            <tbody>
              {c.data.map((r) => (
                <tr key={r.kind} className="border-b border-line-soft">
                  <td className="py-1 pr-2">{r.name}</td>
                  <td className="py-1 pr-2 tabular-nums">{r.trades.toLocaleString()}</td>
                  <td className="py-1 pr-2 tabular-nums">{pct(r.winRate)}</td>
                  <td className="py-1 pr-2 tabular-nums">{usd(r.expectancyUsd)}</td>
                  <td className="py-1 pr-2 tabular-nums">{r.profitFactor ?? "n/a"}</td>
                  <td className="py-1 pr-2 tabular-nums">{usd(-r.maxDrawdownUsd)}</td>
                  <td className="py-1 pr-2 tabular-nums">{pct(r.pLoss90)}</td>
                  <td className="py-1 tabular-nums">{day(r.fromMs)} to {day(r.toMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="mt-1 font-mono text-xs text-ink-muted">{c.isLoading || b.isLoading ? "Reading." : "No other backtest computed yet: open a strategy page to run its probability model."}</p>
      )}
    </VenueSurface>
  );
}
