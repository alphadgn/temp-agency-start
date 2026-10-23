import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";

import { SectionTabs } from "@/components/SectionTabs";
import { foldRoster } from "@/domain/roster";
import { padTokenId } from "@/domain/token";
import { useLedger } from "@/lib/ledger";
import { useStrategies } from "@/lib/strategies";
import {
  listRiskReviews,
  riskReviewAccess,
  runRiskReview,
  type ReviewRecord,
} from "@/lib/risk-review.functions";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { useWalletIdentity } from "@/lib/wallet-slots";

export const Route = createFileRoute("/_authenticated/risk-review")({
  head: () => ({
    meta: [
      { title: "Risk review: TEMP Agency" },
      { name: "description", content: "An AI-generated review of one TEMP's exposure, built only from your own records. Not financial advice." },
      { property: "og:title", content: "Risk review: TEMP Agency" },
      { property: "og:description", content: "Exposure, risks with the numbers behind them, and suggested setting changes you confirm yourself." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RiskReviewPage,
});

export const APPLY_KEY = "temp-risk-apply";

const SEV: Record<string, string> = { high: "bg-tie text-paper", medium: "bg-amber", low: "bg-sunk" };

function ReviewView({ rec, baseText }: { rec: ReviewRecord; baseText: string | null }) {
  const navigate = useNavigate();
  const r = rec.review;
  return (
    <div className="panel mt-4 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg">Review {new Date(rec.createdAt).toLocaleString()}</h2>
        <span className="stencil border-2 border-tie px-2 py-0.5 text-tie">AI-generated: not financial advice</span>
      </div>
      <p className="mt-1 font-mono text-[11px] text-ink-muted">
        Model {rec.model} · TEMP {rec.tempId === null ? "all" : padTokenId(rec.tempId)}
      </p>
      <h3 className="mt-3 text-base">Exposure</h3>
      <p className="mt-1 text-sm">{r.exposureSummary}</p>
      <h3 className="mt-3 text-base">Risks</h3>
      {r.risks.length === 0 && <p className="text-sm text-ink-muted">None named.</p>}
      <ul className="mt-1 space-y-2">
        {r.risks.map((k, i) => (
          <li key={i} className="border-2 border-line p-2">
            <span className={cn("stencil mr-2 px-1", SEV[k.severity])}>{k.severity}</span>
            <strong className="text-sm">{k.title}</strong>
            <p className="mt-1 font-mono text-xs">{k.evidence}</p>
          </li>
        ))}
      </ul>
      <h3 className="mt-3 text-base">Suggested adjustments</h3>
      <p className="text-xs text-ink-muted">
        Every suggestion is checked by the app first. A holder choice can be applied: Apply opens the strategy form pre-filled and you confirm and save there. Anything the app already enforces is marked and has no Apply.
      </p>
      {r.adjustments.length === 0 && <p className="text-sm text-ink-muted">None left after the check.</p>}
      <ul className="mt-1 space-y-2">
        {r.adjustments.map((a, i) => (
          <li key={i} className="border-2 border-line p-2 text-sm">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-mono text-xs">
                {a.setting}: {a.current} {"->"} <strong>{a.suggested}</strong>
              </span>
              <span className={cn("stencil border-2 border-line px-1", a.label === "applied by the app" ? "bg-sunk" : "bg-paper")}>
                {a.label ?? "holder choice"}
              </span>
            </div>
            <p className="mt-1">{a.why}</p>
            <p className="mt-1 text-xs text-ink-muted">Expected effect: {a.expectedEffect}</p>
            {a.label !== "applied by the app" && (
              <button
                type="button"
                className="stencil mt-2 min-h-11 border-2 border-line bg-lime px-3 py-1"
                onClick={() => {
                  try {
                    window.sessionStorage.setItem(
                      APPLY_KEY,
                      `${baseText ? `${baseText}\n\n` : ""}Change ${a.setting} from ${a.current} to ${a.suggested}.`,
                    );
                  } catch {
                    // storage unavailable
                  }
                  void navigate({ to: "/strategy/$venue/$category", params: { venue: "user-data", category: "crypto" } });
                }}
              >
                Apply
              </button>
            )}
          </li>
        ))}
      </ul>
      {r.dropped.length > 0 && (
        <details className="mt-3 border-2 border-line-soft p-2">
          <summary className="stencil cursor-pointer text-ink-muted">Filtered out by the app ({r.dropped.length})</summary>
          <ul className="mt-2 space-y-1 font-mono text-xs">
            {r.dropped.map((d, i) => (
              <li key={i}>
                {d.setting}: {d.current} {"->"} {d.suggested}. Not shown because {d.reason}.
              </li>
            ))}
          </ul>
        </details>
      )}
      {r.dataGaps.length > 0 && (
        <>
          <h3 className="mt-3 text-base">Data gaps</h3>
          <ul className="ml-4 list-disc text-sm">
            {r.dataGaps.map((g, i) => (
              <li key={i}>{g}</li>
            ))}
          </ul>
        </>
      )}
      <details className="mt-3">
        <summary className="stencil cursor-pointer">Data the model saw</summary>
        <pre className="mt-2 max-h-80 overflow-auto bg-sunk p-2 font-mono text-[11px]">
          {rec.inputSummary}
        </pre>
      </details>
    </div>
  );
}

function RiskReviewPage() {
  const { user } = useAuth();
  const walletIdentity = useWalletIdentity();
  const qc = useQueryClient();
  const { events } = useLedger();
  const strategies = useStrategies();
  const getAccess = useServerFn(riskReviewAccess);
  const getList = useServerFn(listRiskReviews);
  const run = useServerFn(runRiskReview);
  const access = useQuery({ queryKey: ["risk-access", user?.id, walletIdentity], queryFn: () => getAccess(), refetchOnWindowFocus: "always", refetchInterval: (query) => query.state.data?.allowed ? false : 30_000 });
  const past = useQuery({ queryKey: ["risk-reviews"], queryFn: () => getList() });
  const temps = useMemo(() => foldRoster(events), [events]);
  const [tempId, setTempId] = useState<string>("all");
  const [strategyId, setStrategyId] = useState<string>("armed");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<ReviewRecord | null>(null);

  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ["risk-access"] });
  }, [walletIdentity, user?.id, qc]);

  const chosen =
    strategyId === "armed" ? (strategies.data ?? []).find((s) => s.armed) : (strategies.data ?? []).find((s) => s.id === strategyId);
  const baseText = chosen ? (chosen.rawText ?? chosen.rawCsv ?? null) : null;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await run({
        data: {
          tempId: tempId === "all" ? null : Number(tempId),
          strategyId: strategyId === "armed" ? null : strategyId,
          notes,
        },
      });
      if (res.ok) {
        setCurrent(res.record);
        void qc.invalidateQueries({ queryKey: ["risk-reviews"] });
        void qc.invalidateQueries({ queryKey: ["risk-access"] });
      } else setError(res.error);
    } catch {
      setError("The review could not be requested. Nothing was produced.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">Risk review</h1>
      <p className="mt-2 max-w-3xl text-sm">
        An AI reads one TEMP's strategy settings and its last 30 days on your own record, then names the risks with the
        numbers behind them. Wallet addresses, emails, keys and order ids are removed before anything is sent.
      </p>

      {access.isLoading ? (
        <p className="mt-4 font-mono text-xs">Checking your wallet on-chain...</p>
      ) : !access.data?.allowed ? (
        <div className="panel mt-4 p-4 text-sm">
          {access.isError || access.data?.unreadable ? (
            <p>Couldn't verify holdings right now. Retrying. No review can run until ownership is verified.</p>
          ) : (
            <p>Risk review is for holders. Link a wallet that holds at least one TEMP. {access.data ? `${access.data.held} TEMPs held · read via ${access.data.source} ${access.data.readAt ? new Date(access.data.readAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}` : ""}</p>
          )}
          <button type="button" onClick={() => void access.refetch()} className="stencil mt-2 border-2 border-line bg-paper px-3 py-2">Retry</button>
        </div>
      ) : (
        <div className="panel mt-4 grid gap-3 p-4 sm:grid-cols-2">
          <p className="font-mono text-xs text-ink-muted sm:col-span-2">{access.data.held} TEMPs held · read via {access.data.source} {access.data.readAt ? new Date(access.data.readAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : ""}</p>
          <label className="text-sm">
            TEMP
            <select value={tempId} onChange={(e) => setTempId(e.target.value)} className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs">
              <option value="all">All my TEMPs</option>
              {temps.map((t) => (
                <option key={t.tempId} value={t.tempId}>
                  {padTokenId(t.tempId)} {t.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Strategy
            <select value={strategyId} onChange={(e) => setStrategyId(e.target.value)} className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs">
              <option value="armed">The armed strategy</option>
              {(strategies.data ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.armed ? " (armed)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm sm:col-span-2">
            Extra notes (optional)
            <textarea value={notes} maxLength={2000} onChange={(e) => setNotes(e.target.value)} rows={3} className="mt-1 block w-full border-2 border-line bg-paper p-2 text-sm" />
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
            <button type="button" disabled={busy} onClick={() => void submit()} className="stencil border-2 border-line bg-lime px-3 py-2 disabled:opacity-60">
              {busy ? "Reviewing..." : "Run risk review"}
            </button>
            <span className="font-mono text-[11px] text-ink-muted">
              {access.data.usedThisHour} of {access.data.perHour} used this hour
            </span>
          </div>
          {error && <p className="border-2 border-tie p-2 font-mono text-xs text-tie sm:col-span-2">{error}</p>}
        </div>
      )}

      {current && <ReviewView rec={current} baseText={baseText} />}

      <h2 className="mt-8 text-xl">Past reviews</h2>
      {past.isError && <p className="font-mono text-xs text-tie">Past reviews could not be read.</p>}
      {past.data?.length === 0 && <p className="text-sm text-ink-muted">None yet.</p>}
      {(past.data ?? []).filter((r) => r.id !== current?.id).map((r) => (
        <ReviewView key={r.id} rec={r} baseText={baseText} />
      ))}
    </main>
  );
}
