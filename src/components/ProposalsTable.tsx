import { useState } from "react";
import { VenueChip } from "@/components/VenueSurface";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listProposals } from "@/lib/desk-run.functions";
import { padTokenId } from "@/domain/token";
import { ApprovalModal, type PendingProposal } from "@/components/ApprovalModal";

function ago(fromIso: string, nowMs: number): string {
  const ms = nowMs - Date.parse(fromIso);
  if (!Number.isFinite(ms) || ms < 0) return "-";
  const m = Math.floor(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 48 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

function countdown(iso: string | null, nowMs: number): string {
  if (!iso) return "no deadline on the record";
  const ms = Date.parse(iso) - nowMs;
  if (ms <= 0) return "expired";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${m}m left`;
}

const STATE_LABEL: Record<string, string> = {
  pending: "waiting on you",
  approved: "approved",
  rejected: "rejected",
  expired: "expired",
  stale_price: "price moved",
  cap_refused: "cap refused",
  placing: "sending to venue",
  placed: "placed at venue",
  failed: "venue refused",
  unknown: "unknown: check Polymarket",
};

/** Proposals, newest first. Read from the record, never edited in place. */
export function ProposalsTable({ nowMs }: { nowMs: number }) {
  const fetchProposals = useServerFn(listProposals);
  const [deciding, setDeciding] = useState<PendingProposal | null>(null);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["proposals"],
    queryFn: () => fetchProposals(),
    refetchInterval: 60_000,
  });

  return (
    <section className="mt-10">
      <h2 className="text-xl">Proposals</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Every proposal the desk has put to you, newest first. A decision is appended to the record;
        no row here is ever rewritten.
      </p>
      {error ? (
        <p className="mt-3 font-mono text-xs" style={{ color: "var(--color-tie)" }}>
          The proposals could not be read: {error instanceof Error ? error.message : "unknown error"}
        </p>
      ) : isLoading ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">Reading the proposals.</p>
      ) : !data || data.length === 0 ? (
        <p className="mt-3 text-sm">No proposals on the record yet.</p>
      ) : (
        <div className="mt-3 overflow-x-auto border-2 border-line bg-bg-raised">
          <table className="stack-sm w-full sm:min-w-[720px] border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line text-left">
                <th className="p-2 font-normal text-ink-muted">State</th>
                <th className="p-2 font-normal text-ink-muted">Age</th>
                <th className="p-2 font-normal text-ink-muted">TEMP</th>
                <th className="p-2 font-normal text-ink-muted">Market</th>
                <th className="p-2 font-normal text-ink-muted">Order</th>
                <th className="p-2 font-normal text-ink-muted">Most it can lose</th>
                <th className="p-2 font-normal text-ink-muted">Book</th>
                <th className="p-2 font-normal text-ink-muted">Decision</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className="border-b-2 border-line-soft align-top last:border-b-0">
                  <td className="p-2 uppercase">{STATE_LABEL[p.state] ?? p.state}</td>
                  <td className="p-2">{ago(p.createdAt, nowMs)}</td>
                  <td className="p-2">{padTokenId(p.tempId)}</td>
                  <td className="max-w-[280px] p-2">{p.question}</td>
                  <td className="p-2">
                    {p.venue === "kraken"
                      ? `BUY ${p.volume ?? "?"} ${p.pair ?? "spot"} @ ${(p.limitCents / 100).toFixed(2)}`
                      : `BUY ${p.outcome.toUpperCase()} ${p.shares} @ ${p.limitCents}c`}
                  </td>
                  <td className="p-2">${(p.maxLossCents / 100).toFixed(2)}</td>
                  <td className="p-2">
                    <VenueChip venue={p.venue} />
                  </td>
                  <td className="p-2">
                    {p.state === "pending"
                      ? (
                          <span className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setDeciding({
                                  id: p.id,
                                  tempId: p.tempId,
                                  question: p.question,
                                  outcome: p.outcome,
                                  limitCents: p.limitCents,
                                  shares: p.shares,
                                  maxLossCents: p.maxLossCents,
                                  modelCents: p.modelCents,
                                  venueCents: p.venueCents,
                                  edgePoints: p.edgePoints,
                                  tokenExpiresAt: p.tokenExpiresAt,
                                })
                              }
                              className="stencil border-2 border-line bg-lime px-2 py-1"
                            >
                              Decide
                            </button>
                            <span>{countdown(p.tokenExpiresAt, nowMs)}</span>
                          </span>
                        )
                      : p.decidedAt
                        ? `${STATE_LABEL[p.state] ?? p.state} ${ago(p.decidedAt, nowMs)} ago${p.orderId ? `: order ${p.orderId}` : ""}${p.error ? `: ${p.error}` : ""}`
                        : "-"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {deciding && (
        <ApprovalModal
          proposal={deciding}
          onClose={() => setDeciding(null)}
          onDecided={() => void refetch()}
        />
      )}
    </section>
  );
}
