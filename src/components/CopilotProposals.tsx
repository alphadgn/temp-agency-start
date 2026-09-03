import { useMemo } from "react";
import type { EmploymentEvent } from "@/domain/events";
import { formatCents } from "@/domain/financial";
import { contextFor, edgeFloorFor, intentFrom, tradableAssessment } from "@/domain/desk";
import { adjudicate, parseIntent, type ProposalOnlyVerdict } from "@/domain/supervisor";
import { formatModelCents, formatPoints } from "@/domain/pricing";
import { EMPTY_BOARD, useDeskBoard } from "@/lib/board";

/**
 * Copilot proposes and waits. Nothing here fills, and nothing here is
 * fabricated: every row is a live Polymarket market the model could price,
 * run through the same supervisor every order runs through.
 *
 * The approval path itself is not connected in this build. Until it is, a
 * proposal is exactly what it says: a reading, not an order.
 */
export function CopilotProposals({
  tempId,
  events,
}: {
  tempId: number;
  events: readonly EmploymentEvent[];
}) {
  const board = useDeskBoard();
  const floor = useMemo(() => edgeFloorFor(tempId, events), [tempId, events]);

  const proposals = useMemo(() => {
    const asOf = board.data?.asOf ?? 0;
    return (board.data?.priceable ?? [])
      .map((market, index) => {
        const shares = 60 + ((tempId + index * 7) % 5) * 30;
        const assessment = tradableAssessment(
          market.assessment,
          market.costCents,
          market.crossEdgePoints,
          floor.points,
        );
        const intent = intentFrom(assessment, tempId, shares);
        const parsed = parseIntent(intent);
        if (!parsed.ok || parsed.intent.kind !== "buy") return null;
        const ctx = contextFor(tempId, events, "copilot", asOf, market.question.expiryMs);
        const verdict = adjudicate(parsed.intent, ctx, asOf);
        if (verdict.kind !== "proposal_only") return null;
        return {
          key: market.marketId,
          assessment,
          verdict: verdict as ProposalOnlyVerdict,
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);
  }, [tempId, events, board.data]);

  return (
    <section className="panel p-4">
      <h2 className="text-base">Copilot proposals</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Copilot proposes and waits. It cannot fill. Each row is one order for one market at one
        price for one size; the most it can lose is exactly what it costs.
      </p>
      <p className="mt-1 font-mono text-xs text-ink-faint">
        Calibrated edge floor {formatPoints(floor.points)} — {floor.rationale}
      </p>

      {proposals.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">
          {board.isLoading
            ? "Reading the venue."
            : board.error
              ? "The venue read failed, so nothing is priced here."
              : (board.data?.priceable.length ?? 0) === 0
                ? EMPTY_BOARD
                : "No proposal is waiting. Nothing on the board clears the calibrated floor, and standing aside is on the record."}
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {proposals.map((p) => {
            const intent = p.verdict.intent;
            // This surface is the Polymarket board. Spot proposals live on
            // the Kraken surface and are not folded in here.
            if (intent.kind === "spot_buy") return null;
            return (
              <li key={p.key} className="border-2 border-line p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-sm">
                    BUY {intent.outcome.toUpperCase()} {intent.shares} @{" "}
                    {formatCents(intent.limitCents)}
                  </span>
                  <span className="stencil border-2 border-line bg-amber px-2 py-1 text-ink">
                    awaiting approval
                  </span>
                </div>
                <div className="mt-1 text-sm">{p.assessment.question}</div>

                <dl className="mt-2 grid grid-cols-2 gap-x-4 font-mono text-xs">
                  <dt className="text-ink-muted">Venue</dt>
                  <dd className="text-right tabular-nums">{formatCents(intent.limitCents)}</dd>
                  <dt className="text-ink-muted">Model</dt>
                  <dd className="text-right tabular-nums">
                    {formatModelCents(
                      intent.outcome === "yes"
                        ? p.assessment.modelYesCents
                        : p.assessment.modelYesCents === null
                          ? null
                          : 100 - p.assessment.modelYesCents,
                    )}
                  </dd>
                  <dt className="text-ink-muted">Edge</dt>
                  <dd className="text-right tabular-nums">{formatPoints(intent.edgePoints)}</dd>
                  <dt className="text-ink-muted">Most it can lose (exact)</dt>
                  <dd className="text-right tabular-nums">
                    ${(p.verdict.maxLossCents / 100).toFixed(2)}
                  </dd>
                </dl>

                <p className="mt-2 font-mono text-[11px] text-ink-faint">
                  The approval path is not connected yet, so this places nothing.
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
