import { copilotProposals } from "@/domain/proposal";
import type { EmploymentEvent } from "@/domain/events";
import { formatCents } from "@/domain/financial";
import { stampUtc } from "@/components/EmploymentRecordTable";

/**
 * Copilot proposals. A proposal waits. There is no path here that fills it:
 * the holder's signature is the only thing that completes an order, and
 * signing is not built yet.
 */
export function CopilotProposals({
  tempId,
  events,
}: {
  tempId: number;
  events: readonly EmploymentEvent[];
}) {
  const proposals = copilotProposals(tempId, events);

  return (
    <section className="panel p-4">
      <h2 className="text-base">Copilot proposals</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Copilot proposes and waits. It cannot fill. Each row is an unsigned order for one market at
        one price for one size; the most it can lose is exactly what it costs.
      </p>

      {proposals.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">
          No proposal is waiting. This TEMP has recorded no actionable decision at the Copilot desk.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {proposals.map((p) => (
            <li key={p.proposalId} className="border-2 border-line p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="font-mono text-sm">
                  BUY {p.outcome.toUpperCase()} {p.shares} @ {formatCents(p.limitCents)}
                </span>
                <span className="stencil border-2 border-line bg-amber px-2 py-1 text-ink">awaiting signature</span>
              </div>
              <div className="mt-1 text-sm">{p.market}</div>
              <dl className="mt-2 grid grid-cols-2 gap-x-4 font-mono text-xs">
                <dt className="text-ink-muted">Venue</dt>
                <dd className="text-right tabular-nums">{formatCents(p.venueCents)}</dd>
                <dt className="text-ink-muted">Model</dt>
                <dd className="text-right tabular-nums">{formatCents(p.modelCents)}</dd>
                <dt className="text-ink-muted">Edge</dt>
                <dd className="text-right tabular-nums">
                  {Math.abs(p.edgePoints).toFixed(1)}pt
                </dd>
                <dt className="text-ink-muted">Most it can lose</dt>
                <dd className="text-right tabular-nums">
                  {(p.maxLossCents / 100).toFixed(2)} USD
                </dd>
                <dt className="text-ink-muted">Formed</dt>
                <dd className="text-right tabular-nums">{stampUtc(p.at)}</dd>
              </dl>
              <button
                type="button"
                disabled
                title="A signature from your own wallet is required. Signing is not built yet."
                className="stencil mt-3 w-full cursor-not-allowed border-2 border-line bg-sunk px-3 py-2 text-ink-faint"
              >
                Signature required — signing not built yet
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
