import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";

import {
  confirmOwnProposal,
  rejectOwnProposal,
  reviewOwnProposal,
  type DecisionResult,
  type ReviewResult,
} from "@/lib/approval.functions";
import { padTokenId } from "@/domain/token";

/**
 * Deciding a proposal in the app. It shows exactly what the email shows, and
 * it runs exactly the same server-side path: re-price against the venue,
 * re-check the caps, then a second deliberate click to place. Reading this
 * panel changes nothing.
 */

export interface PendingProposal {
  readonly id: string;
  readonly tempId: number;
  readonly question: string;
  readonly outcome: string;
  readonly limitCents: number;
  readonly shares: number;
  readonly maxLossCents: number;
  readonly modelCents: number | null;
  readonly venueCents: number | null;
  readonly edgePoints: number | null;
  readonly tokenExpiresAt: string | null;
}

export function ApprovalModal({
  proposal,
  onClose,
  onDecided,
  heading = "Decide this proposal",
}: {
  proposal: PendingProposal;
  onClose: () => void;
  onDecided: () => void;
  heading?: string;
}) {
  const review = useServerFn(reviewOwnProposal);
  const confirm = useServerFn(confirmOwnProposal);
  const reject = useServerFn(rejectOwnProposal);

  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<ReviewResult | null>(null);
  const [outcome, setOutcome] = useState<DecisionResult | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  useEffect(() => {
    let live = true;
    setChecking(true);
    review({ data: { id: proposal.id } })
      .then((r) => {
        if (live) setChecked(r);
      })
      .catch((e: unknown) => {
        if (live) setFailure(e instanceof Error ? e.message : "the venue could not be re-read");
      })
      .finally(() => {
        if (live) setChecking(false);
      });
    return () => {
      live = false;
    };
  }, [proposal.id, review]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  const act = async (kind: "approve" | "reject") => {
    setBusy(true);
    setFailure(null);
    try {
      const result = kind === "approve"
        ? await confirm({ data: { id: proposal.id } })
        : await reject({ data: { id: proposal.id, reason: reason.trim() || undefined } });
      setOutcome(result);
      onDecided();
    } catch (e) {
      setFailure(e instanceof Error ? e.message : "the decision did not complete");
    } finally {
      setBusy(false);
    }
  };

  const modelForOutcome =
    proposal.modelCents === null
      ? null
      : proposal.outcome === "yes"
        ? proposal.modelCents
        : Math.round((100 - proposal.modelCents) * 10) / 10;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-ink/40 p-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={heading}
        className="mt-2 max-h-[calc(100dvh-2rem)] w-full max-w-2xl overflow-y-auto border-2 border-line bg-paper p-4 hard-sm sm:mt-10"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between border-b-2 border-line pb-2">
          <h2 className="text-xl">{heading}</h2>
          <button type="button" onClick={onClose} className="stencil min-h-11 px-2 underline">
            Close
          </button>
        </div>

        <div className="stencil mt-3 text-ink-muted">
          {"REAL MONEY: your own funds at the venue"}
        </div>
        <p className="mt-1 text-sm">{proposal.question}</p>

        <dl className="mt-3 grid grid-cols-2 gap-[2px] border-2 border-line bg-line sm:grid-cols-3">
          {[
            { k: "temp", v: padTokenId(proposal.tempId) },
            { k: "order", v: `BUY ${proposal.outcome.toUpperCase()} ${proposal.shares} @ ${proposal.limitCents}c` },
            { k: "most it can lose", v: `$${(proposal.maxLossCents / 100).toFixed(2)}` },
            { k: "model", v: modelForOutcome === null ? "not priced" : `${modelForOutcome}c` },
            { k: "venue", v: proposal.venueCents === null ? "not read" : `${proposal.venueCents}c` },
            { k: "edge", v: proposal.edgePoints === null ? "unknown" : `${proposal.edgePoints.toFixed(1)}pt` },
          ].map((row) => (
            <div key={row.k} className="bg-paper p-3">
              <dt className="stencil text-ink-muted">{row.k}</dt>
              <dd className="mt-1 font-mono text-sm tabular-nums">{row.v}</dd>
            </div>
          ))}
        </dl>

        {checking && (
          <p className="mt-3 font-mono text-xs text-ink-muted">
            Re-reading the venue price before anything can be approved.
          </p>
        )}

        {failure && (
          <p className="mt-3 border-2 border-tie p-2 font-mono text-xs" role="alert">
            {failure}
          </p>
        )}

        {outcome ? (
          <div className="mt-3 border-2 border-line bg-sunk p-3">
            <div className="stencil text-ink-muted">{outcome.state.replace(/_/g, " ")}</div>
            <p className="mt-1 text-sm font-bold">{outcome.headline}</p>
            <p className="mt-1 text-sm">{outcome.detail}</p>
          </div>
        ) : (
          checked && (
            <>
              <div className="mt-3 border-2 border-line bg-sunk p-3">
                <p className="text-sm font-bold">{checked.headline}</p>
                <p className="mt-1 text-sm">{checked.detail}</p>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!checked.confirmable || busy}
                  onClick={() => void act("approve")}
                  className="stencil min-h-11 border-2 border-line bg-lime px-4 py-2 hard-sm disabled:opacity-40"
                >
                  {busy ? "Working" : "Trade: real money"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void act("reject")}
                  className="stencil min-h-11 border-2 border-line bg-paper px-4 py-2 hard-sm disabled:opacity-40"
                >
                  Cancel this trade
                </button>
              </div>
              <label className="mt-3 block font-mono text-xs">
                Reason for cancelling (optional, kept on the record)
                <input
                  value={reason}
                  maxLength={200}
                  onChange={(e) => setReason(e.target.value)}
                  className="mt-1 block min-h-11 w-full border-2 border-line bg-paper px-2 py-1 text-base"
                />
              </label>
              <p className="mt-2 font-mono text-xs text-ink-faint">
                Rejecting is final and immediate. Approving re-prices, re-checks every cap, and only
                then acts: the same checks the emailed link runs.
              </p>
            </>
          )
        )}
      </div>
    </div>
  );
}
