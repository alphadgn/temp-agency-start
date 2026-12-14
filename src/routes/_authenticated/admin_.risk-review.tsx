import type React from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SuggestionCycles } from "@/components/SuggestionCycles";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";

import { RiskManagementPanel } from "@/components/RiskManagementPanel";
import { ReviewSuggestionActions } from "@/components/ReviewSuggestionActions";
import { foldRoster } from "@/domain/roster";
import { padTokenId } from "@/domain/token";
import { tidyReview } from "@/domain/risk-review";
import { useLedger } from "@/lib/ledger";
import { distinctStrategies, useStrategies } from "@/lib/strategies";
import {
  listRiskReviews,
  nextRiskReview,
  riskReviewAccess,
  runRiskReview,
  type ReviewRecord,
} from "@/lib/risk-review.functions";
import { cn } from "@/lib/utils";
import { useAuth } from "@/lib/auth";
import { useWalletIdentity } from "@/lib/wallet-slots";
import { canStagePaper } from "@/domain/review-qc";
import { canAccessDailyRiskReview } from "@/domain/admin";
import { getStaffStatus } from "@/lib/admin.functions";
import { readReviewDecisions } from "@/lib/review-paper.functions";
import { visibleReviewAdjustments } from "@/domain/review-visibility";

export const Route = createFileRoute("/_authenticated/admin_/risk-review")({
  head: () => ({
    meta: [
      { title: "Risk settings & daily review (admin): TEMP Agency" },
      { name: "description", content: "Admin only. Risk settings for the armed strategy and the daily risk review of your own records. Not financial advice." },
      { property: "og:title", content: "Risk settings & daily review (admin): TEMP Agency" },
      { property: "og:description", content: "Admin only. Worst-case loss, fees, reward:risk and the daily risk review." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RiskReviewPage,
});

const SEV: Record<string, string> = { high: "bg-tie text-paper", medium: "bg-amber", low: "bg-sunk" };

function ReviewView({ rec, controls }: { rec: ReviewRecord; controls?: React.ReactNode }) {
  // Older reviews were stored with raw floats; show money to the cent and other numbers to 2 decimals.
  const r = useMemo(() => tidyReview(rec.review), [rec.review]);
  const readDecisions = useServerFn(readReviewDecisions);
  const decisions = useQuery({ queryKey: ["review-decisions", rec.id], queryFn: () => readDecisions({ data: { reviewId: rec.id } }) });
  const adjustments = visibleReviewAdjustments(r.adjustments, decisions.data ?? []);
  return (
    <div className="panel mt-4 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg">Review {new Date(rec.createdAt).toLocaleString()}</h2>
        <span className="stencil border-2 border-tie px-2 py-0.5 text-tie">Not financial advice</span>
      </div>
      <p className="mt-1 font-mono text-[11px] text-ink-muted">
        Model {rec.model} · TEMP {rec.tempId === null ? "all" : padTokenId(rec.tempId)}
      </p>
      <QcStamp qc={rec.qc} />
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
      <div id="suggestions" className="mt-3 scroll-mt-24">
      <h3 id={`suggestions-${rec.id}`} className="text-base">Suggested adjustments</h3>
      <p className="text-xs text-ink-muted">
        Holder choices are not applied automatically. Paper research is separate from live funds.
      </p>
      {decisions.isPending && <p className="text-sm text-ink-muted">Reading recommendations...</p>}
      {decisions.isError && <p role="alert" className="text-sm text-tie">Recommendations could not be read.</p>}
      {decisions.isSuccess && adjustments.length === 0 && <p className="text-sm text-ink-muted">No recommendations remaining.</p>}
      <ul className="mt-1 space-y-2">
        {decisions.isSuccess && adjustments.map(({ suggestion: a, index: i }) => (
          <li key={i} data-actionable-suggestion={a.label !== "applied by the app" ? "" : undefined} className="scroll-mt-24 border-2 border-line p-2 text-sm">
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
            {a.label !== "applied by the app" && !canStagePaper(rec.qc.verdict) && (
              <p className="stencil mt-2 text-xs text-tie">Held by QC inspection: no Apply or paper study until a review passes.</p>
            )}
            {a.label !== "applied by the app" && (
              <ReviewSuggestionActions reviewId={rec.id} index={i} suggestion={a} qcVerdict={rec.qc.verdict} />
            )}
          </li>
        ))}
      </ul>
      </div>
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
      {controls}
      <details className="mt-3">
        <summary className="stencil cursor-pointer">Data the model saw</summary>
        <pre className="mt-2 max-h-80 overflow-auto bg-sunk p-2 font-mono text-[11px]">
          {rec.inputSummary}
        </pre>
      </details>
    </div>
  );
}

function NotFoundLike() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-16">
      <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Not found</h1>
      <p className="mt-2 text-sm text-ink-muted">There is nothing at this address.</p>
      <Link to="/" className="stencil mt-4 inline-block border-2 border-line bg-bg-raised px-3 py-2">Go home</Link>
    </main>
  );
}

function RiskReviewPage() {
  const { user } = useAuth();
  const statusFn = useServerFn(getStaffStatus);
  const { data: staff, isLoading } = useQuery({
    queryKey: ["staff-status", user?.id ?? null],
    queryFn: () => statusFn(),
    enabled: !!user,
    staleTime: 60_000,
  });
  if (isLoading) return <main className="mx-auto max-w-6xl px-4 py-6 font-mono text-xs text-ink-muted">Reading.</main>;
  if (!canAccessDailyRiskReview(staff?.role ?? null)) return <NotFoundLike />;
  return <RiskReviewContent />;
}

function RiskReviewContent() {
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
  const getNext = useServerFn(nextRiskReview);
  const next = useQuery({ queryKey: ["risk-review-next"], queryFn: () => getNext(), refetchInterval: 60_000 });
  const temps = useMemo(() => foldRoster(events), [events]);
  const [tempId, setTempId] = useState<string>("all");
  /** "" = the armed strategy (shown once, marked "(armed)"). */
  const [strategyId, setStrategyId] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [current, setCurrent] = useState<ReviewRecord | null>(null);

  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ["risk-access"] });
  }, [walletIdentity, user?.id, qc]);

  const options = useMemo(() => distinctStrategies(strategies.data ?? []), [strategies.data]);
  const armedId = options.find((s) => s.armed)?.id ?? "";
  const selectedId = strategyId || armedId;

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await run({
        data: {
          tempId: tempId === "all" ? null : Number(tempId),
          strategyId: !selectedId || selectedId === armedId ? null : selectedId,
          notes,
        },
      });
      if (res.ok) {
        setCurrent(res.record);
        void qc.invalidateQueries({ queryKey: ["risk-reviews"] });
        void qc.invalidateQueries({ queryKey: ["risk-review-next"] });
        void qc.invalidateQueries({ queryKey: ["risk-access"] });
      } else setError(res.error);
    } catch {
      setError("The review could not be requested. Nothing was produced.");
    } finally {
      setBusy(false);
    }
  };

  const controlsNode = (
    <>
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
            <select value={selectedId} onChange={(e) => setStrategyId(e.target.value)} className="mt-1 block w-full border-2 border-line bg-paper p-2 font-mono text-xs">
              {!armedId && <option value="">No strategy armed</option>}
              {options.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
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
              {busy ? "Reviewing..." : "Run now (override)"}
            </button>
            <span className="font-mono text-[11px] text-ink-muted">
              {access.data.usedThisHour} of {access.data.perHour} used this hour
            </span>
          </div>
          {error && <p className="border-2 border-tie p-2 font-mono text-xs text-tie sm:col-span-2">{error}</p>}
        </div>
      )}

    </>
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <Link to="/admin" className="stencil inline-flex min-h-11 items-center border-2 border-line bg-paper px-3 py-2 text-xs">‹ Admin console</Link>
      <p className="stencil mt-4 text-xs">Admin only</p>
      <h1 className="text-2xl">Risk settings & daily review</h1>
      <RiskManagementPanel />
      <h2 className="mt-8 text-xl">Daily risk review</h2>
      <p className="mt-2 max-w-3xl text-sm">
        Every 24 hours an agent reads your armed strategy's settings and the last 30 days on your own record, then names the
        risks with the numbers behind them. Only the latest review is shown; a new one replaces it. Wallet addresses,
        emails, keys and order ids are removed before anything is sent.
      </p>
      <Countdown nextAt={next.data?.nextAt ?? null} lastAt={next.data?.lastAt ?? null} />

      <h2 id="latest-review" className="mt-8 scroll-mt-24 text-xl">Latest review</h2>
      {past.isError && <p className="font-mono text-xs text-tie">The latest review could not be read.</p>}
      {!current && past.data?.length === 0 && <p className="text-sm text-ink-muted">None yet. The first automatic review runs within a few minutes of the schedule picking you up, or press Run now (override).</p>}
      {(() => {
        const latest = current ?? past.data?.[0] ?? null;
        return latest ? <ReviewView rec={latest} controls={controlsNode} /> : controlsNode;
      })()}
      <SuggestionCycles />
    </main>
  );
}

/** Time left to the next automatic review, ticking every second. */
function Countdown({ nextAt, lastAt }: { nextAt: string | null; lastAt: string | null }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  if (now === null) return null;
  let text: string;
  if (!nextAt) text = "Next automatic review: as soon as the schedule picks you up (it checks every minute).";
  else {
    const left = Date.parse(nextAt) - now;
    if (left <= 0) text = "Next automatic review: due now; the schedule runs it within a few minutes.";
    else {
      const h = Math.floor(left / 3_600_000);
      const m = Math.floor((left % 3_600_000) / 60_000);
      const sec = Math.floor((left % 60_000) / 1000);
      text = `Next automatic review in ${h}h ${String(m).padStart(2, "0")}m ${String(sec).padStart(2, "0")}s (${new Date(nextAt).toISOString().slice(0, 16).replace("T", " ")} UTC).`;
    }
  }
  return (
    <p role="timer" aria-live="off" className="mt-2 font-mono text-xs">
      {text}
      {lastAt ? ` Last review ${new Date(lastAt).toISOString().slice(0, 16).replace("T", " ")} UTC.` : ""} Run now (override) replaces the review and restarts the 24 hours.
    </p>
  );
}

function QcStamp({ qc }: { qc: ReviewRecord["qc"] }) {
  const tone = qc.verdict === "PASSED" ? "bg-lime" : qc.verdict === "PASSED WITH CAUTION" ? "bg-amber" : "bg-tie text-bg";
  return (
    <div className="mt-3 border-2 border-line p-2">
      <p className="flex flex-wrap items-baseline gap-2">
        <span className={cn("stencil border-2 border-line px-2 py-0.5 font-bold", tone)}>QC inspection: {qc.verdict}</span>
        <span className="font-mono text-xs">Health score {qc.score}/100</span>
      </p>
      <ul className="mt-2 space-y-0.5 font-mono text-[11px]">
        {qc.checks.map((c) => (
          <li key={c.key}><strong className="uppercase">{c.status}</strong> · {c.label}: {c.detail}</li>
        ))}
      </ul>
    </div>
  );
}
