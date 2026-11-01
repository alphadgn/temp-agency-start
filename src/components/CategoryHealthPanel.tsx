import { strategyDisplayName } from "@/domain/strategy-names";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { readCategoryHealth } from "@/lib/category-health.functions";
import { adminCategoryHealth, adminRunCategoryHealth } from "@/lib/admin.functions";
import { useState } from "react";
import { categoryRuleSet, type TradingCategoryId } from "@/domain/category-rules";
import { HEALTH_LIMITS } from "@/domain/category-health";

type Row = {
  runAt: string;
  category: string;
  strategyName: string;
  status: "healthy" | "watch" | "failing";
  numbers: Record<string, number | string | boolean | null>;
  reasons: readonly string[];
};

const STATUS_CLASS: Record<Row["status"], string> = {
  healthy: "bg-on text-paper",
  watch: "bg-amber",
  failing: "bg-tie text-paper",
};
const STATUS_TEXT: Record<Row["status"], string> = { healthy: "Healthy", watch: "Watch", failing: "Failing" };

const num = (v: unknown, unit = "") => (typeof v === "number" ? `${v}${unit}` : "n/a");

function HealthRows({ rows }: { rows: readonly Row[] }) {
  return (
    <ul className="mt-3 grid gap-3 md:grid-cols-2">
      {rows.map((r, i) => {
        const n = r.numbers;
        const label = (() => {
          try {
            return categoryRuleSet(r.category as TradingCategoryId).label;
          } catch {
            return r.category;
          }
        })();
        return (
          <li key={`${r.strategyName}-${i}`} className="panel p-3 font-mono text-xs">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="stencil">{strategyDisplayName(r.strategyName)} · {label}</span>
              <span className={`stencil border-2 border-line px-2 py-0.5 ${STATUS_CLASS[r.status]}`}>{STATUS_TEXT[r.status]}</span>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
              <dt className="text-ink-muted">Closed trades, 30 days</dt><dd>{num(n["closed30"])} ({num(n["wins30"])} won)</dd>
              <dt className="text-ink-muted">Realised, 30 days</dt><dd>{typeof n["realised30Usd"] === "number" ? `$${(n["realised30Usd"] as number).toFixed(2)}` : "n/a"}</dd>
              <dt className="text-ink-muted">Chance of losing 8.5%+ of account</dt><dd>{typeof n["mcAccountLoss"] === "number" ? `${Math.round((n["mcAccountLoss"] as number) * 1000) / 10}%` : n["accountUsd"] == null ? "not computed (account value unknown)" : `not computed (${num(n["mcSample"])} trades)`}</dd>
              <dt className="text-ink-muted">Stops</dt><dd>{n["stopRequired"] ? `${num(n["rulesWithStop"])} of ${num(n["rulesTotal"])} rules; ${num(n["openUnprotected"])} open unprotected` : "not used (prediction market)"}</dd>
              <dt className="text-ink-muted">Price data age</dt><dd>{n["dataAgeMinutes"] === null ? "no stored data" : num(n["dataAgeMinutes"], " min")}</dd>
              <dt className="text-ink-muted">Venue errors, 24h</dt><dd>{num(n["venueErrors24h"])}</dd>
            </dl>
            {r.reasons.length > 0 && <p className="mt-2 break-words text-ink-muted">{r.reasons.join("; ")}.</p>}
          </li>
        );
      })}
    </ul>
  );
}

function Legend({ runAt, nextRunAt }: { runAt: string | null; nextRunAt: string | null }) {
  return (
    <p className="mt-1 max-w-3xl text-xs text-ink-muted">
      Reviewed every 6 hours from recent results, account loss chance, stop compliance, data freshness and venue errors.
      Failing: a stop-loss or trailing stop missing, an unprotected position, price data over {HEALTH_LIMITS.failDataMinutes / 60} h old, {HEALTH_LIMITS.failVenueErrors}+ venue errors
      in 24 h, or a {HEALTH_LIMITS.failAccountLossChance * 100}%+ chance of losing {HEALTH_LIMITS.accountLossShare * 100}% or more of your entire account value (when it is known).
      Watch: data over {HEALTH_LIMITS.watchDataMinutes} min old, any venue error, or a negative 30-day result. It reads only and never changes a strategy.
      {runAt ? ` Last review ${new Date(runAt).toISOString().slice(0, 16).replace("T", " ")} UTC.` : ""}
      {nextRunAt ? ` Next about ${new Date(nextRunAt).toISOString().slice(11, 16)} UTC.` : ""}
    </p>
  );
}

/** One Strategy menu category's health, the holder's own strategies only. */
export function CategoryHealthPanel({ group }: { group: "crypto" | "metals" | "energy" | "indices" | "prediction" }) {
  const fn = useServerFn(readCategoryHealth);
  const q = useQuery({ queryKey: ["category-health", group], queryFn: () => fn({ data: { group } }), refetchInterval: 300_000 });
  return (
    <section className="mt-8" aria-labelledby={`health-${group}`}>
      <h2 id={`health-${group}`} className="text-xl">Category health</h2>
      <Legend runAt={q.data?.rows[0]?.runAt ?? null} nextRunAt={q.data?.nextRunAt ?? null} />
      {q.isLoading && <p className="mt-2 font-mono text-xs text-ink-muted">Reading.</p>}
      {q.error && <p className="mt-2 font-mono text-xs text-tie">{q.error instanceof Error ? q.error.message : "the read failed"}</p>}
      {q.data && q.data.rows.length === 0 && <p className="mt-2 font-mono text-xs text-ink-muted">No strategy of yours in this category was reviewed yet (only armed or saved strategies are reviewed).</p>}
      {q.data && q.data.rows.length > 0 && <HealthRows rows={q.data.rows} />}
    </section>
  );
}

/** Every holder's latest reports, grouped by category (staff console). */
export function AdminCategoryHealth() {
  const fn = useServerFn(adminCategoryHealth);
  const run = useServerFn(adminRunCategoryHealth);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["admin-category-health"], queryFn: () => fn(), refetchInterval: 300_000 });
  if (q.isLoading) return <p className="font-mono text-xs text-ink-muted">Reading.</p>;
  if (q.error) return <p className="font-mono text-xs text-tie">{q.error instanceof Error ? q.error.message : "the read failed"}</p>;
  const rows = q.data?.rows ?? [];
  const cats = [...new Set(rows.map((r) => r.category))];
  return (
    <div>
      <h2 className="text-xl">Category health</h2>
      <Legend runAt={rows[0]?.runAt ?? null} nextRunAt={q.data?.nextRunAt ?? null} />
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setNote(null);
          try {
            const r = await run();
            setNote(`Reviewed ${r.reviewed} strategies; ${r.failing} failing.`);
            await q.refetch();
          } catch (e) {
            setNote(e instanceof Error ? e.message : "The review did not run.");
          } finally {
            setBusy(false);
          }
        }}
        className="stencil mt-2 min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs hard-sm disabled:opacity-50"
      >
        {busy ? "Reviewing." : "Run review now"}
      </button>
      {note && <p role="status" className="mt-2 font-mono text-xs">{note}</p>}
      {rows.length === 0 && <p className="mt-2 font-mono text-xs text-ink-muted">No review has run yet.</p>}
      {cats.map((c) => {
        const mine = rows.filter((r) => r.category === c);
        const counts = (["healthy", "watch", "failing"] as const).map((s) => `${mine.filter((r) => r.status === s).length} ${STATUS_TEXT[s]}`).join(" · ");
        return (
          <section key={c} className="mt-6">
            <h3 className="text-base">{(() => { try { return categoryRuleSet(c as TradingCategoryId).label; } catch { return c; } })()} <span className="font-mono text-xs text-ink-muted">{counts}</span></h3>
            <HealthRows rows={mine} />
          </section>
        );
      })}
    </div>
  );
}
