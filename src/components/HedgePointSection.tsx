import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { VenueSurface } from "@/components/VenueSurface";
import { StrategyParamsEditor } from "@/components/StrategyParamsEditor";
import { ProbabilityPanel } from "@/components/ProbabilityPanel";
import { GoLiveActions } from "@/components/GoLiveActions";
import type { StrategySource } from "@/domain/strategy-sources";
import { hedgeDefaults, type HedgeParams } from "@/domain/hedge-point";
import { HEDGE_FIXED_NOTES, hedgeParamSpecs, hedgePatch, hedgeValues } from "@/domain/hedge-point-params";
import { perpsAcknowledgments } from "@/domain/go-live";
import { readHedgeBacktest, readHedgeStatus, saveHedgeStrategy, setHedgeParams, type HedgeStatus } from "@/lib/hedge-point.functions";
import { STRATEGIES_KEY, useStrategies } from "@/lib/strategies";
import type { StoredStrategy } from "@/lib/strategy.functions";

/**
 * The Hedge Point on a venue/category page: what data it has right now,
 * the saved strategy (settings as numbered versions, lifecycle per pair, Go
 * paper / Go live), and its BACKTEST. Paper is the default; the Kalshi
 * listing is paper only.
 */

const hhmmss = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(11, 19) : "never");

function dealerLine(status: HedgeStatus | undefined, variant: "full" | "flow", maxAgeS: number): string {
  if (variant === "flow") return "Dealer positioning: not used (Order Flow Only)";
  const d = status?.dealer ?? [];
  const live = d.filter((x) => x.observedAt && x.ageSeconds !== null && x.ageSeconds <= maxAgeS);
  if (live.length === 0) return "Dealer positioning: unavailable — not used";
  const latest = live.map((x) => x.observedAt!).sort().at(-1)!;
  return `Dealer positioning: live (Deribit, as of ${hhmmss(latest)} UTC) for ${live.map((x) => x.currency).join(" and ")}; SOL: Awaiting data — no options feed`;
}

function flowLine(status: HedgeStatus | undefined, quote: string): string {
  const rows = (status?.flow ?? []).filter((f) => f.pair.endsWith(`/${quote}`));
  const latest = rows.map((r) => r.latest).filter((x): x is string => x !== null).sort().at(-1) ?? null;
  if (!latest) return "Order flow: not stored yet (Kraken trades)";
  const age = (Date.now() - Date.parse(latest)) / 1000;
  return age <= 180 ? "Order flow: live (Kraken trades)" : `Order flow: stale (last bar ${hhmmss(latest)} UTC)`;
}

export function HedgePointSection({ source }: { source: StrategySource }) {
  const hv = source.hedge!;
  const status = useServerFn(readHedgeStatus);
  const st = useQuery({ queryKey: ["hedge-status"], queryFn: () => status(), refetchInterval: 30_000 });
  const strategies = useStrategies();
  const mine = (strategies.data ?? []).filter((s) => s.kind === "hedge_point" && s.hedge?.variant === hv.variant && s.hedge?.venue === hv.venue);
  const defaults = hedgeDefaults(hv.variant, hv.venue);
  return (
    <section id={source.anchor} aria-label={source.label} className="mt-6 scroll-mt-4">
      <VenueSurface venue={source.venue} className="panel p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl">{source.label}</h2>
          <span className="stencil border-2 border-line bg-sunk px-2 py-0.5 text-[10px]">{hv.venue === "kalshi" ? "PAPER ONLY" : "PAPER by default · LIVE only via Go live"}</span>
        </div>
        <ul className="mt-2 flex flex-wrap gap-2" aria-label="Tags">
          {(source.tags ?? []).map((t) => (
            <li key={t} className="stencil border-2 border-line bg-raised px-1.5 py-0.5 text-[10px]">{t}</li>
          ))}
        </ul>
        <p className="mt-2 max-w-3xl text-sm">{source.intro}</p>
      </VenueSurface>

      <section className="panel mt-4 p-4" aria-label="Data feeds">
        <ul className="space-y-1 font-mono text-xs">
          <li>{st.isLoading ? "Dealer positioning: checking" : dealerLine(st.data, hv.variant, mine[0]?.hedge?.dealer_feed_age_s ?? defaults.dealer_feed_age_s)}</li>
          <li>{st.isLoading ? "Order flow: checking" : flowLine(st.data, mine[0]?.hedge?.quote ?? defaults.quote)}</li>
        </ul>
        {hv.variant === "full" && (
          <p className="mt-2 text-[11px] text-ink-muted">
            Dealer gamma is an ESTIMATE: who holds the options is not public. It assumes dealers are short calls and long puts; GEX = gamma × open interest × contract size × spot² × 0.01. Levels: the largest absolute-GEX strikes, the call wall, the put wall and the zero-gamma flip.
            {st.data?.dealer.map((d) => (d.observedAt ? ` ${d.currency}: ${d.regime ?? "unknown"}, call wall ${d.callWall ?? "n/a"}, put wall ${d.putWall ?? "n/a"}, flip ${d.zeroGamma ?? "n/a"}.` : "")).join("")}
          </p>
        )}
        <p className="mt-2 text-[11px] text-ink-muted">
          Order-flow history: {(st.data?.flow ?? []).map((f) => `${f.pair} since ${(f.historyDone ? f.inception : f.since)?.slice(0, 10) ?? "none yet"}, ${f.bars.toLocaleString()} bars, ${f.historyPct === null ? "walk to inception not started" : f.historyDone ? "100% complete (back to the first trade)" : `${f.historyPct}% complete${f.inception ? ` (first trade ${f.inception.slice(0, 10)})` : ""}`}`).join(" · ") || "none yet"}.
        </p>
      </section>

      {strategies.data && mine.length === 0 && <NewHedge source={source} defaults={defaults} />}
      {mine.map((s) => (
        <SavedHedge key={s.id} s={s} status={st.data} />
      ))}
      <HedgeBacktestPanel variant={hv.variant} />
      {hv.variant === "flow" && <ProbabilityPanel kind="hedge_point_flow" title="Probability model: The Hedge Point, Order Flow Only" />}
    </section>
  );
}

function ShortAcks({ p, checked, onChange }: { p: Pick<HedgeParams, "max_stake_usd">; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <fieldset className="mt-3 border-2 border-line p-3 text-xs">
      <legend className="stencil px-1 text-[10px]">Kalshi acknowledgments (needed for Long and short)</legend>
      <ul className="list-disc pl-5">
        {perpsAcknowledgments({ leverage: 1, marginUsd: p.max_stake_usd, maxFundingPct: 0 }).map((a) => <li key={a}>{a}</li>)}
      </ul>
      <label className="mt-2 flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        I have read these. Shorts here stay paper.
      </label>
    </fieldset>
  );
}

function NewHedge({ source, defaults }: { source: StrategySource; defaults: HedgeParams }) {
  const qc = useQueryClient();
  const save = useServerFn(saveHedgeStrategy);
  const [ack, setAck] = useState(false);
  const hv = source.hedge!;
  return (
    <>
      {hv.venue === "kalshi" && <ShortAcks p={defaults} checked={ack} onChange={setAck} />}
      <StrategyParamsEditor
        title="Settings (saved as version 1)"
        specs={hedgeParamSpecs(defaults)}
        values={hedgeValues(defaults)}
        fixedNotes={HEDGE_FIXED_NOTES}
        requireChange={false}
        saveLabel={`Save ${source.label}`}
        savedText="Saved, not armed. Press Go paper on it below to arm it."
        onSave={async (values) => {
          const r = await save({ data: { variant: hv.variant, venue: hv.venue, params: hedgePatch(values, defaults), acknowledged: ack } });
          if (r.ok) await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
          return r.ok ? { ok: true } : r;
        }}
      />
    </>
  );
}

function SavedHedge({ s, status }: { s: StoredStrategy; status: HedgeStatus | undefined }) {
  const qc = useQueryClient();
  const update = useServerFn(setHedgeParams);
  const [ack, setAck] = useState(false);
  const p = s.hedge;
  const life = (status?.lifecycle ?? []).filter((l) => l.strategyId === s.id);
  const versions = (status?.versions ?? []).filter((v) => v.strategyId === s.id);
  return (
    <section className="panel mt-4 p-4" aria-label={s.label}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base">{s.label}</h3>
        <span className="font-mono text-xs">{s.armed ? "ARMED" : "not armed"}{p ? ` · version ${p.version}` : ""}</span>
      </div>
      {!p && <p className="mt-2 text-sm">These settings no longer validate. Save a new one from defaults; nothing runs on this one.</p>}
      {life.length > 0 && (
        <table className="mt-3 w-full font-mono text-[11px]">
          <caption className="stencil text-left text-[10px]">Rule checks: what each pair is doing and why</caption>
          <thead><tr className="text-left text-ink-muted"><th className="pr-2">Pair</th><th className="pr-2">Book</th><th className="pr-2">State</th><th>Why</th></tr></thead>
          <tbody>
            {life.map((l) => (
              <tr key={l.pair + l.mode} className="border-t border-line-soft align-top">
                <td className="pr-2">{l.pair}</td>
                <td className="pr-2">{l.mode === "live" ? "LIVE · real funds" : "PAPER"}</td>
                <td className="pr-2">{l.state}</td>
                <td>{l.reason ?? ""} <span className="text-ink-muted">({hhmmss(l.updatedAt)} UTC)</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {p && (
        <>
          {p.venue === "kalshi" && <ShortAcks p={p} checked={ack || p.shorts_acknowledged_at !== null} onChange={setAck} />}
          <StrategyParamsEditor
            key={`${s.id}:${p.version}`}
            title="Every setting this strategy uses"
            specs={hedgeParamSpecs(p)}
            values={hedgeValues(p)}
            fixedNotes={HEDGE_FIXED_NOTES}
            saveLabel="Save as a new version"
            savedText="Saved as a new version. It applies from the next bar; open positions keep the exit plan of the version they entered on."
            onSave={async (values) => {
              const r = await update({ data: { id: s.id, params: hedgePatch(values, p), acknowledged: ack } });
              if (r.ok) await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
              return r.ok ? { ok: true } : r;
            }}
          />
          {versions.length > 0 && <p className="mt-2 font-mono text-[11px] text-ink-muted">Versions: {versions.map((v) => `v${v.version} ${v.createdAt.slice(0, 16).replace("T", " ")}`).join(" · ")}</p>}
        </>
      )}
      <div className="mt-3">
        <GoLiveActions
          strategyId={s.id}
          venue="kraken"
          armed={s.armed}
          paperOnly={p?.venue === "kraken" ? null : "The Hedge Point on Kalshi CLI is paper only: Kalshi perps are not live in this app."}
        />
      </div>
    </section>
  );
}

const usd = (n: number | null) => (n === null ? "n/a" : `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`);

function HedgeBacktestPanel({ variant }: { variant: "full" | "flow" }) {
  const read = useServerFn(readHedgeBacktest);
  const q = useQuery({ queryKey: ["hedge-backtest", variant], queryFn: () => read({ data: { variant } }), staleTime: 10 * 60_000 });
  const r = q.data && q.data.ok ? q.data : null;
  const s = r?.summary;
  const pts = s?.equity ?? [];
  const w = 600;
  const h = 120;
  const ys = pts.map((p) => p.usd);
  const minY = Math.min(0, ...ys);
  const maxY = Math.max(0, ...ys);
  const t0 = pts[0]?.t ?? 0;
  const t1 = pts.at(-1)?.t ?? 1;
  const x = (t: number) => (t1 === t0 ? 0 : Math.round(((t - t0) / (t1 - t0)) * w));
  const y = (v: number) => Math.round(h - ((v - minY) / Math.max(maxY - minY, 1e-9)) * h);
  return (
    <section className="panel mt-4 p-4" aria-label="Backtest">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base">Backtest: {variant === "full" ? "Full mode" : "Order Flow Only"}, all stored data</h3>
        <span className="stencil border-2 border-line bg-sunk px-2 py-0.5 text-[10px]">BACKTEST · simulation, not a trading record</span>
      </div>
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Running the backtest over stored trade-flow bars.</p>}
      {q.data && !q.data.ok && <p className="mt-2 font-mono text-xs">{q.data.reason}</p>}
      {r && (
        <>
          {r.insufficient && <p className="mt-2 border-2 border-line p-2 font-mono text-xs">Insufficient point-in-time options data: Full mode only runs where a dealer-gamma snapshot we stored was in force. It is never reconstructed.</p>}
          <p className="mt-2 font-mono text-[11px] text-ink-muted">{r.dataNote}</p>
          {s && (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 font-mono text-xs sm:grid-cols-4">
              <dt className="text-ink-muted">Trades</dt><dd>{s.trades}</dd>
              <dt className="text-ink-muted">Win rate</dt><dd>{s.winRate === null ? "n/a" : `${(s.winRate * 100).toFixed(1)}%`}</dd>
              <dt className="text-ink-muted">Expectancy</dt><dd>{usd(s.expectancyUsd)}{s.expectancyR === null ? "" : ` (${s.expectancyR}R)`}</dd>
              <dt className="text-ink-muted">Profit factor</dt><dd>{s.profitFactor ?? "n/a"}</dd>
              <dt className="text-ink-muted">Net P&amp;L</dt><dd>{usd(s.netPnlUsd)}</dd>
              <dt className="text-ink-muted">Max drawdown</dt><dd>{usd(-s.maxDrawdownUsd)}</dd>
              <dt className="text-ink-muted">Exposure</dt><dd>{s.exposurePct === null ? "n/a" : `${s.exposurePct}%`}</dd>
              <dt className="text-ink-muted">Setups armed</dt><dd>{s.setupsArmed}</dd>
            </dl>
          )}
          {s && (
            <p className="mt-2 font-mono text-[11px] text-ink-muted">
              Rejected setups: {Object.entries(s.rejected).map(([k, v]) => `${k} ${v}`).join(", ") || "none"}. Data gaps: {s.flatBars.toLocaleString()} of {s.bars.toLocaleString()} bars had no trades (no flow){variant === "full" ? `; ${s.barsWithoutGamma.toLocaleString()} bars had no stored dealer snapshot` : ""}. Ambiguous candles (stop assumed first): {s.ambiguousCandles}.
            </p>
          )}
          {pts.length > 1 && (
            <svg viewBox={`0 0 ${w} ${h}`} className="mt-3 h-32 w-full border-2 border-line bg-raised" role="img" aria-label={`Backtest equity curve ending at ${usd(s?.netPnlUsd ?? 0)}`} preserveAspectRatio="none">
              <line x1={0} x2={w} y1={y(0)} y2={y(0)} stroke="var(--line-soft)" strokeWidth={1} />
              <path d={pts.map((p, i) => `${i === 0 ? "M" : "L"}${x(p.t)},${y(p.usd)}`).join(" ")} fill="none" stroke="var(--fg)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
            </svg>
          )}
          {s && <ul className="mt-2 list-disc pl-5 text-[11px] text-ink-muted">{s.assumptions.map((a) => <li key={a}>{a}</li>)}</ul>}
          <p className="mt-1 font-mono text-[11px] text-ink-muted">Computed {r.computedAt.slice(0, 16).replace("T", " ")} UTC.</p>
        </>
      )}
    </section>
  );
}
