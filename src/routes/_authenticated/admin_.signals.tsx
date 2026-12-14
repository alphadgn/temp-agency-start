import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { RouteError } from "@/components/RouteStates";
import { canAccessDailyRiskReview } from "@/domain/admin";
import { SIGNAL_PROVIDER_LABEL, signalReasonText } from "@/domain/signal-intake";
import { getStaffStatus } from "@/lib/admin.functions";
import {
  createSignalKey,
  readSignalIntakeAdmin,
  revokeSignalKey,
  setSignalSourceEnabled,
  type SignalAdminData,
} from "@/lib/signal-intake.functions";

export const Route = createFileRoute("/_authenticated/admin_/signals")({
  head: () => ({
    meta: [
      { title: "OptiTrade AI, TradingView signals (admin): TEMP Agency" },
      { name: "description", content: "Admin only. The private TradingView webhook address, per-strategy switches and the incoming alert log. Alerts never place an order." },
      { property: "og:title", content: "OptiTrade AI, TradingView signals (admin): TEMP Agency" },
      { property: "og:description", content: "Admin only. Incoming OptiTrade alert log and webhook controls." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: SignalsAdminPage,
  errorComponent: RouteError,
});

const btn = "stencil inline-flex min-h-11 items-center border-2 border-line bg-paper px-3 py-2 text-xs disabled:opacity-50";

function utc(iso: string | null): string {
  return iso ? `${new Date(iso).toISOString().slice(0, 19).replace("T", " ")} UTC` : "Never";
}

function SignalsAdminPage() {
  const statusFn = useServerFn(getStaffStatus);
  const { data: staff, isLoading } = useQuery({ queryKey: ["staff-status-page"], queryFn: () => statusFn() });
  if (isLoading) return <main className="mx-auto max-w-6xl px-4 py-6 font-mono text-xs text-ink-muted">Reading.</main>;
  if (!canAccessDailyRiskReview(staff?.role ?? null)) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-16">
        <h1 className="text-[clamp(1.5rem,7vw,1.875rem)]">Not found</h1>
        <p className="mt-2 text-sm text-ink-muted">There is nothing at this address.</p>
        <Link to="/" className="stencil mt-4 inline-block border-2 border-line bg-bg-raised px-3 py-2">Go home</Link>
      </main>
    );
  }
  return <SignalsAdmin />;
}

function SignalsAdmin() {
  const qc = useQueryClient();
  const read = useServerFn(readSignalIntakeAdmin);
  const create = useServerFn(createSignalKey);
  const revoke = useServerFn(revokeSignalKey);
  const toggle = useServerFn(setSignalSourceEnabled);
  const q = useQuery({ queryKey: ["signal-intake-admin"], queryFn: () => read(), refetchInterval: 30_000 });
  const [sourceId, setSourceId] = useState<string>("");
  const [fresh, setFresh] = useState<{ url: string; hint: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["signal-intake-admin"] });
  const createM = useMutation({
    mutationFn: () => create({ data: { sourceId: sourceId === "" ? null : sourceId } }),
    onSuccess: (r) => { setFresh(r); setCopied(false); void refresh(); },
  });
  const revokeM = useMutation({ mutationFn: (id: string) => revoke({ data: { id } }), onSuccess: () => void refresh() });
  const toggleM = useMutation({ mutationFn: (v: { id: string; enabled: boolean }) => toggle({ data: v }), onSuccess: () => void refresh() });
  const error = createM.error ?? revokeM.error ?? toggleM.error;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <Link to="/admin" className="font-mono text-xs underline">Back to Admin</Link>
      <h1 className="mt-2 text-[clamp(1.5rem,7vw,1.875rem)]">{SIGNAL_PROVIDER_LABEL}</h1>
      <p className="mt-2 max-w-3xl text-sm">
        TradingView sends OptiTrade alerts to a private address. Every alert is stored exactly as received, read for the symbol,
        side, event and prices it states, and filed for review. A field the alert does not state stays blank.
        An alert cannot place, propose or approve an order, in paper or live.
      </p>

      {q.isPending && <p className="mt-6 font-mono text-xs text-ink-muted">Reading the alert log...</p>}
      {q.isError && (
        <div role="alert" className="panel mt-6 p-4 text-sm">
          <p>The alert log could not be read.</p>
          <button type="button" onClick={() => void q.refetch()} className={`${btn} mt-2`}>Retry</button>
        </div>
      )}
      {error && <p role="alert" className="mt-4 font-mono text-xs text-tie">{error instanceof Error ? error.message : "That did not go through."}</p>}

      {q.data && (
        <>
          <Status data={q.data} />

          <section aria-labelledby="addr-heading" className="panel mt-6 p-3 sm:p-4">
            <h2 id="addr-heading" className="text-xl">Webhook addresses</h2>
            <p className="mt-1 max-w-3xl text-sm">
              Create one address per strategy so each alert is filed under the strategy that sent it. The full address is shown
              once. To rotate, create a new address, paste it into TradingView, then revoke the old one.
            </p>
            <div className="mt-3 grid gap-2 sm:flex sm:items-end">
              <label className="grid gap-1 font-mono text-xs">
                Strategy
                <select value={sourceId} onChange={(e) => setSourceId(e.target.value)} className="min-h-11 border-2 border-line bg-paper px-2">
                  <option value="">Not tied to one strategy</option>
                  {q.data.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </label>
              <button type="button" className={`${btn} bg-lime`} disabled={createM.isPending} onClick={() => createM.mutate()}>
                {createM.isPending ? "Creating..." : "Create address"}
              </button>
            </div>
            {fresh && (
              <div role="status" className="mt-3 border-2 border-line bg-amber p-3">
                <p className="text-sm">Copy this address now. It will not be shown again.</p>
                <p className="mt-2 break-all border-2 border-line bg-paper p-2 font-mono text-xs">{fresh.url}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" className={btn} onClick={() => { void navigator.clipboard.writeText(fresh.url).then(() => setCopied(true)); }}>
                    {copied ? "Copied" : "Copy address"}
                  </button>
                  <button type="button" className={btn} onClick={() => setFresh(null)}>I have saved it</button>
                </div>
              </div>
            )}
            {q.data.keys.length === 0 ? (
              <p className="mt-3 border-2 border-dashed border-line-soft p-3 font-mono text-xs text-ink-muted">No address has been created.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {q.data.keys.map((k) => (
                  <li key={k.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-2 border-line bg-paper p-2">
                    <div className="min-w-0 font-mono text-xs">
                      <p className="truncate">...{k.hint} · {q.data.sources.find((s) => s.id === k.sourceId)?.name ?? "Not tied to one strategy"}</p>
                      <p className="mt-1 text-[11px] text-ink-muted">Created {utc(k.createdAt)} · Last alert {utc(k.lastUsedAt)}</p>
                    </div>
                    {k.revokedAt ? (
                      <span className="stencil shrink-0 border-2 border-line bg-sunk px-2 py-0.5 text-[10px]">Revoked</span>
                    ) : (
                      <button type="button" className={`${btn} shrink-0`} disabled={revokeM.isPending} onClick={() => revokeM.mutate(k.id)}>Revoke</button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="src-heading" className="panel mt-6 p-3 sm:p-4">
            <h2 id="src-heading" className="text-xl">Strategies</h2>
            <p className="mt-1 max-w-3xl text-sm">An alert arriving on the address of a strategy that is off is logged as rejected.</p>
            <ul className="mt-3 space-y-2">
              {q.data.sources.map((s) => (
                <li key={s.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-2 border-line bg-paper p-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{s.name}</p>
                    <p className="font-mono text-[11px] text-ink-muted">{s.enabled ? "On" : "Off"} · Paper qualification: not started</p>
                  </div>
                  <button type="button" className={`${btn} shrink-0`} aria-pressed={s.enabled} disabled={toggleM.isPending} onClick={() => toggleM.mutate({ id: s.id, enabled: !s.enabled })}>
                    {s.enabled ? "Turn off" : "Turn on"}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="log-heading" className="panel mt-6 p-3 sm:p-4">
            <h2 id="log-heading" className="text-xl">Alert log</h2>
            <p className="mt-1 text-sm">The newest 50 requests, with the original message.</p>
            {q.data.events.length === 0 ? (
              <p className="mt-3 border-2 border-dashed border-line-soft p-3 font-mono text-xs text-ink-muted">No request has arrived.</p>
            ) : (
              <ul className="mt-3 space-y-2">
                {q.data.events.map((e) => (
                  <li key={e.id} className="border-2 border-line bg-paper p-2">
                    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-2">
                      <span className="min-w-0 truncate font-mono text-xs">{utc(e.receivedAt)}</span>
                      <span className="stencil shrink-0 border-2 border-line px-1 text-[10px]">{e.status}</span>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-ink-muted">
                      {q.data.sources.find((s) => s.id === e.sourceId)?.name ?? "No strategy"} · {e.keyHint ? `address ...${e.keyHint}` : "no valid address"} · {e.contentType ?? "no content type"} · {e.bodyBytes} bytes
                    </p>
                    <p className="mt-1 text-sm">{signalReasonText(e.reason)}</p>
                    {(e.symbol || e.direction || e.eventType) && (
                      <p className="mt-1 break-words font-mono text-xs">
                        Read from the message: {[
                          `symbol ${e.symbol ?? "not stated"}`,
                          e.exchange ? `exchange ${e.exchange}` : null,
                          `side ${e.direction ?? "not stated"}`,
                          `event ${e.eventType ?? "not stated"}`,
                          e.timeframe ? `timeframe ${e.timeframe}` : null,
                          e.details,
                          e.signalAt ? `fired ${utc(e.signalAt)}` : null,
                        ].filter(Boolean).join(" · ")}
                      </p>
                    )}
                    {e.rawBody !== null && (
                      <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-all border-2 border-line-soft bg-sunk p-2 font-mono text-[11px]">{e.rawBody}</pre>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}

function Status({ data }: { data: SignalAdminData }) {
  const active = data.keys.filter((k) => k.revokedAt === null).length;
  const connection = active === 0 ? "No address created" : data.lastReceivedAt ? "Receiving" : "Waiting for the first alert";
  const cells: [string, string][] = [
    ["Connection", connection],
    ["Last alert received", utc(data.lastReceivedAt)],
    ["Total requests", String(data.counts.total)],
    ["Accepted", String(data.counts.accepted)],
    ["Rejected", String(data.counts.rejected)],
    ["Quarantined", String(data.counts.quarantined)],
    ["Duplicate", String(data.counts.duplicate)],
    ["Last rejection", data.lastProblem ? `${utc(data.lastProblem.at)}: ${signalReasonText(data.lastProblem.reason)}` : "None"],
  ];
  return (
    <section aria-label="Status" className="mt-6 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {cells.map(([label, value]) => (
        <div key={label} className="panel min-w-0 p-2">
          <p className="stencil text-[10px] text-ink-muted">{label}</p>
          <p className="mt-1 break-words font-mono text-sm">{value}</p>
        </div>
      ))}
    </section>
  );
}
