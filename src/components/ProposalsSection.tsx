import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { DEFAULT_TAKER_RATE, predictionFeeCents, spotFeeCents } from "@/domain/fees";
import { useServerFn } from "@tanstack/react-start";

import { listProposals } from "@/lib/desk-run.functions";
import { padTokenId } from "@/domain/token";
import { ApprovalModal, type PendingProposal } from "@/components/ApprovalModal";
import { ProposalsTable } from "@/components/ProposalsTable";

/** The Proposals section at the bottom of My Desk (formerly its own tab). */
function remaining(iso: string | null, nowMs: number): string {
  if (!iso) return "no deadline on the record";
  const ms = Date.parse(iso) - nowMs;
  if (!Number.isFinite(ms)) return "no deadline on the record";
  if (ms <= 0) return "expired";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}

/** What pressing Approve does, in plain terms, with an estimated fee. */
function approvingWill(p: {
  venue: string;
  pair: string | null;
  volume: number | null;
  shares: number;
  limitCents: number;
  outcome: string;
}): string {
  const size = p.venue === "polymarket" ? p.shares : (p.volume ?? p.shares);
  const fee =
    p.venue === "polymarket"
      ? predictionFeeCents(size, p.limitCents, 0)
      : spotFeeCents(size, p.limitCents, DEFAULT_TAKER_RATE);
  const where = p.venue === "polymarket" ? "the prediction market" : p.venue === "kraken" ? "Kraken" : "Robinhood";
  const what =
    p.venue === "polymarket"
      ? `buy ${size} ${p.outcome.toUpperCase()} at up to ${p.limitCents}c`
      : `buy ${size} ${p.pair ?? ""} at up to $${(p.limitCents / 100).toFixed(2)}`;
  return `Re-price, re-check caps and live trading, then send a limit order to ${where}: ${what}. Estimated fee $${(fee / 100).toFixed(2)}${p.venue === "polymarket" ? " (taker fee on this market is usually zero)" : ` at the ${(DEFAULT_TAKER_RATE * 100).toFixed(2)}% entry rate`}.`;
}

export function ProposalsSection() {
  const fetchProposals = useServerFn(listProposals);
  const [deciding, setDeciding] = useState<PendingProposal | null>(null);
  const nowMs = Date.now();
  const { user } = useAuth();

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["proposals"],
    queryFn: () => fetchProposals(),
    refetchInterval: 30_000,
  });

  // Each row moves pending -> approved -> placed/resting -> filled/cancelled
  // live: the holder's own proposal rows push changes here.
  useEffect(() => {
    if (!user) return;
    const ch = supabase
      .channel(`proposals-${user.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "proposals", filter: `user_id=eq.${user.id}` },
        () => void refetch(),
      )
      .subscribe();
    return () => void supabase.removeChannel(ch);
  }, [user, refetch]);

  // Old /proposals links land here: scroll once the list has loaded.
  useEffect(() => {
    const h = window.location.hash;
    if (isLoading || !(h === "#proposals" || h.startsWith("#proposal-"))) return;
    const el = document.getElementById(h.slice(1)) ?? document.getElementById("proposals");
    el?.scrollIntoView({ block: "start" });
  }, [isLoading]);

  const pending = (data ?? []).filter((p) => p.state === "pending");

  return (
    <section id="proposals" className="mt-10 scroll-mt-24">
      <h2 className="text-xl">Proposals</h2>
      <p className="stencil mt-1 text-fg-muted">Waiting on you</p>
      <p className="mt-3 max-w-2xl text-sm text-fg-muted">
        A proposal is a trade a TEMP has worked out and cannot place by itself. Nothing here fills
        until you say so, here or from the emailed link. When the link expires the proposal expires
        with it and is recorded as expired.
      </p>

      <section className="mt-8">
        {error ? (
          <p className="font-mono text-xs" style={{ color: "var(--color-tie)" }}>
            The proposals could not be read:{" "}
            {error instanceof Error ? error.message : "unknown error"}
          </p>
        ) : isLoading ? (
          <p className="font-mono text-xs text-fg-muted">Reading the proposals.</p>
        ) : pending.length === 0 ? (
          <p className="border-2 border-line bg-bg-raised p-5 font-mono text-sm">
            No proposal is waiting on a decision. A TEMP proposes only when an armed strategy, an
            active assignment and a live book agree there is edge.
          </p>
        ) : (
          <div className="overflow-x-auto border-2 border-line bg-bg-raised">
            <table className="stack-sm w-full sm:min-w-[820px] border-collapse font-mono text-xs">
              <thead>
                <tr className="border-b-2 border-line text-left">
                  <th className="p-2 font-normal text-fg-muted">Venue</th>
                  <th className="p-2 font-normal text-fg-muted">TEMP</th>
                  <th className="p-2 font-normal text-fg-muted">Pair / market</th>
                  <th className="p-2 font-normal text-fg-muted">Price</th>
                  <th className="p-2 font-normal text-fg-muted">Size</th>
                  <th className="p-2 font-normal text-fg-muted">Most it can lose</th>
                  <th className="p-2 font-normal text-fg-muted">Approving will</th>
                  <th className="p-2 font-normal text-fg-muted">Time left</th>
                  <th className="p-2 font-normal text-fg-muted">Decision</th>
                </tr>
              </thead>
              <tbody aria-live="polite">
                {pending.map((p) => (
                  <tr key={p.id} id={`proposal-${p.id}`} className="scroll-mt-24 border-b-2 border-line-soft align-top last:border-b-0 target:bg-lime">
                    <td className="p-2 uppercase">{p.venue}</td>
                    <td className="p-2">{padTokenId(p.tempId)}</td>
                    <td className="max-w-[260px] p-2">
                      {p.venue === "kraken" ? (p.pair ?? "spot") : p.question}
                    </td>
                    <td className="p-2">
                      {p.venue === "kraken"
                        ? `$${(p.limitCents / 100).toFixed(2)}`
                        : `${p.limitCents}c ${p.outcome.toUpperCase()}`}
                    </td>
                    <td className="p-2">{p.venue === "kraken" ? (p.volume ?? "?") : p.shares}</td>
                    <td className="p-2">${(p.maxLossCents / 100).toFixed(2)}</td>
                    <td className="max-w-[240px] p-2">{approvingWill(p)}</td>
                    <td className="p-2">{remaining(p.tokenExpiresAt, nowMs)}</td>
                    <td className="p-2">
                      <button
                        type="button"
                        className="stencil border-2 border-line bg-lime px-2 py-1"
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
                      >
                        Decide
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ProposalsTable nowMs={nowMs} />

      {deciding && (
        <ApprovalModal
          proposal={deciding}
          heading="Trade found"
          onClose={() => setDeciding(null)}
          onDecided={() => void refetch()}
        />
      )}
    </section>
  );
}
