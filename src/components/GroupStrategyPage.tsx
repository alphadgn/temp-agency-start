import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { VenueChip, VenueSurface } from "@/components/VenueSurface";
import { StrategyParamsEditor } from "@/components/StrategyParamsEditor";
import { BacktestPanel } from "@/components/BacktestPanel";
import { ProbabilityPanel } from "@/components/ProbabilityPanel";
import { EventEdgePanel } from "@/components/EventEdgePanel";
import { assetGroupById } from "@/domain/asset-groups";
import { PERPS_PARAMS, type ParamValue } from "@/domain/strategy-params";
import type { StrategySource } from "@/domain/strategy-sources";
import { kalshiStatus, readPerps, readPerpsGoLive, savePerps } from "@/lib/kalshi.functions";
import { CredentialPostureList } from "@/components/CredentialPostureList";
import { PerpsLocationNotice, usePerpsLocation } from "@/components/PerpsLocationNotice";

const STATUS: Record<string, string> = { live: "live", paper: "paper only", read: "connected for reads", later: "later" };

/** The Kalshi Perps and probability-edge sections of a venue/category page: the group, its venues and indicators, and (perps) settings, Go live and backtest. */
export function GroupStrategyPage({ source }: { source: StrategySource }) {
  const group = assetGroupById(source.group);
  return (
    <section id={source.anchor} aria-label={source.label} className="mt-6 scroll-mt-4">
      <VenueSurface venue={source.venue} className="panel p-4">
        <h2 className="text-xl">{source.label}</h2>
        <p className="mt-2 max-w-3xl text-sm">{source.intro}</p>
      </VenueSurface>
      {group && (
        <div className="mt-6 grid gap-6 lg:grid-cols-2">
          <section className="panel p-4" aria-labelledby="group-venues">
            <h2 id="group-venues" className="text-base">{group.label}: where it trades</h2>
            <p className="mt-1 text-sm text-ink-muted">{group.assets.join(", ")}</p>
            <ul className="mt-3 space-y-2">
              {group.venues.map((v) => (
                <li key={v.venue + v.what} className="font-mono text-xs">
                  <VenueChip venue={v.venue} /> <span className="ml-1">{v.what}</span> · <span className="stencil">{STATUS[v.status]}</span>
                  {v.note && <p className="mt-1 text-[11px] text-ink-muted">{v.note}</p>}
                </li>
              ))}
            </ul>
          </section>
          <section className="panel p-4" aria-labelledby="group-indicators">
            <h2 id="group-indicators" className="text-base">Default indicators</h2>
            <p className="mt-1 text-sm text-ink-muted">{group.approach}</p>
            <ul className="mt-3 list-disc pl-5 text-sm">
              {group.indicators.map((i) => <li key={i}>{i}</li>)}
            </ul>
          </section>
        </div>
      )}
      {source.template === "perps" && group && group.id !== "prediction" && <PerpsSection group={group.id} />}
      {source.template === "prediction" && (
        <section className="panel mt-6 p-4">
          <h2 className="text-base">Polymarket today</h2>
          <p className="mt-1 text-sm">
            The probability-edge rules already run on Polymarket through the strategies on{" "}
            <Link to="/strategy/$venue/$category" params={{ venue: "user-data", category: "prediction" }} className="underline">User data · Prediction markets</Link>: model probability vs price, the
            edge floor, liquidity, volume and days to resolution, with the most a contract can lose equal to its cost. Kalshi event contracts are
            read with your Kalshi key; placing them is not built yet.
          </p>
        </section>
      )}
      {source.template === "prediction" && source.venue === "kalshi" && <EventEdgePanel />}
    </section>
  );
}

function PerpsSection({ group }: { group: "crypto" | "metals" | "energy" | "indices" }) {
  const qc = useQueryClient();
  const read = useServerFn(readPerps);
  const save = useServerFn(savePerps);
  const status = useServerFn(kalshiStatus);
  const goLive = useServerFn(readPerpsGoLive);
  const loc = usePerpsLocation();
  const q = useQuery({ queryKey: ["perps", group], queryFn: () => read({ data: { group } }) });
  const st = useQuery({ queryKey: ["kalshi-status"], queryFn: () => status(), staleTime: 60_000 });
  const [open, setOpen] = useState(false);
  const gl = useQuery({ queryKey: ["perps-go-live", group], queryFn: () => goLive({ data: { group } }), enabled: open });
  return (
    <>
      <VenueSurface venue="kalshi" className="panel mt-6 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base">Kalshi Perps settings</h2>
          <span className="font-mono text-xs">
            Kalshi: {st.isLoading ? "checking" : st.data?.posture.entered ? "key stored" : "no key stored"}
            {st.data?.posture.entered ? ` · verified when saved · perps snapshot ${st.data.perpsEnabled === true ? "enabled" : st.data.perpsEnabled === false ? "not enabled" : "unknown"}` : ""}
            {st.data?.posture.liveEnabled ? " · account live on" : " · account live off"}
            {" · "}
            <Link to="/live-trading" hash="kalshi" className="underline">Live Trading Settings</Link>
          </span>
        </div>
        <PerpsLocationNotice access={loc.access} declared={loc.declared} onResidence={loc.setDeclared} />
        {st.data?.posture && <CredentialPostureList posture={st.data.posture} />}
        {q.data && (
          <div className={loc.access.blocked ? "pointer-events-none opacity-60" : undefined} aria-disabled={loc.access.blocked || undefined}>
          <StrategyParamsEditor
            key={JSON.stringify(q.data.params)}
            title="Every setting this strategy uses"
            specs={PERPS_PARAMS}
            values={q.data.params as unknown as Record<string, ParamValue>}
            fixedNotes={[
              "Leverage is capped at 5x by the app, whatever Kalshi allows. Spot stays unleveraged.",
              "Liquidation buffer: an entry whose liquidation price is within 2x the stop distance is refused.",
              "Worst case in the account risk budget = the worse of the stop loss and the distance to liquidation.",
              "Live perps orders stay blocked until isolated margin exists. Saving settings does not place an order.",
            ]}
            requireChange={q.data.saved}
            onSave={async (values) => {
              if (loc.access.blocked) return { ok: false, reason: loc.access.notice };
              const r = await save({ data: { group, params: values, declaredResidence: loc.declared } });
              if (r.ok) await qc.invalidateQueries({ queryKey: ["perps", group] });
              return r.ok ? { ok: true } : { ok: false, reason: r.error };
            }}
          />
          </div>
        )}
        <div className="mt-4">
          <button type="button" disabled={loc.access.blocked} onClick={() => setOpen((v) => !v)} className="stencil min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs disabled:opacity-50" aria-expanded={open}>
            Go live
          </button>
        </div>
        {open && (
          <div className="mt-3 border-2 border-line bg-paper p-3 text-sm text-ink" role="region" aria-label="Go live: Kalshi Perps">
            {gl.isLoading && <p className="font-mono text-xs">Checking readiness.</p>}
            {gl.data && (
              <>
                <h3 className="stencil text-xs">You would be accepting</h3>
                <ul className="mt-1 list-disc pl-5">
                  {gl.data.acknowledgments.map((a) => <li key={a}>{a}</li>)}
                </ul>
                <h3 className="stencil mt-3 text-xs">What blocks it</h3>
                <ul className="mt-1 list-disc pl-5 text-tie">
                  {gl.data.blockers.map((b) => <li key={b}>{b}</li>)}
                </ul>
                <button type="button" disabled className="stencil mt-3 min-h-11 border-2 border-line bg-sunk px-3 py-2 text-xs opacity-60">
                  I accept and go live (blocked)
                </button>
              </>
            )}
          </div>
        )}
      </VenueSurface>
      {group === "crypto" ? (
        <>
          <BacktestPanel kind="kalshi_perps" title="Backtest: Kalshi Perps on BTC, ETH and SOL, full stored history" />
          <ProbabilityPanel kind="kalshi_perps" title="Probability model: Kalshi Perps" />
        </>
      ) : (
        <p className="mt-4 font-mono text-xs text-ink-muted">Backtest: no stored price history for this group yet, so none is shown.</p>
      )}
    </>
  );
}
