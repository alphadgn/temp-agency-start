import { useMemo, useState } from "react";
import type { EmploymentEvent } from "@/domain/events";
import { formatCents } from "@/domain/financial";
import { contextFor, deskAssessments, edgeFloorFor, intentFrom } from "@/domain/demo-desk";
import { DEMO_NOW } from "@/domain/seed";
import {
  adjudicate,
  approveWithSignature,
  fill,
  parseIntent,
  type ProposalOnlyVerdict,
} from "@/domain/supervisor";
import { buildOrderTypedData, orderDigest, typedDataRows } from "@/domain/signing";
import { formatPoints } from "@/domain/pricing";
import { DEMO_SIGNATURE_NOTICE, demoWallet, SignatureRejected } from "@/lib/wallet";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";

/**
 * Copilot proposes and waits. Nothing here fills on its own: the flow is
 * assessment -> typed intent -> schema parse -> adjudicate -> proposal, and
 * only the holder's signature turns a proposal into a fill.
 */

type SignState = "awaiting_signature" | "requesting" | "signed" | "rejected";

const TTL_MS = 6 * 60 * 60 * 1000;

export function CopilotProposals({
  tempId,
  events,
}: {
  tempId: number;
  events: readonly EmploymentEvent[];
}) {
  const { append, nextEventId } = useLedger();
  const [states, setStates] = useState<Record<string, SignState>>({});
  const [openStruct, setOpenStruct] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const floor = useMemo(() => edgeFloorFor(tempId, events), [tempId, events]);

  const proposals = useMemo(() => {
    return deskAssessments(DEMO_NOW, floor.points)
      .map((assessment, index) => {
        const shares = 60 + ((tempId + index * 7) % 5) * 30;
        const intent = intentFrom(assessment, tempId, shares);
        const parsed = parseIntent(intent);
        if (!parsed.ok || parsed.intent.kind !== "buy") return null;
        const ctx = contextFor(tempId, events, "copilot", assessment.questionId, DEMO_NOW);
        const verdict = adjudicate(parsed.intent, ctx, DEMO_NOW);
        if (verdict.kind !== "proposal_only") return null;
        const typedData = buildOrderTypedData({
          market: parsed.intent.market,
          questionId: parsed.intent.questionId,
          outcome: parsed.intent.outcome,
          side: "buy",
          shares: parsed.intent.shares,
          priceCents: parsed.intent.limitCents,
          tempId,
          nowMs: DEMO_NOW,
          ttlMs: TTL_MS,
          nonce: 1000 + index,
        });
        return {
          key: assessment.questionId,
          assessment,
          verdict: verdict as ProposalOnlyVerdict,
          typedData,
          digest: orderDigest(typedData),
        };
      })
      .filter((p): p is NonNullable<typeof p> => p !== null);
  }, [tempId, events, floor.points]);

  async function onSign(key: string, proposal: (typeof proposals)[number]) {
    setError(null);
    setStates((s) => ({ ...s, [key]: "requesting" }));
    const now = Date.now();
    try {
      const receipt = await demoWallet.signTypedData(proposal.typedData, now);
      const approved = approveWithSignature(proposal.verdict, receipt);
      const filled = fill(approved, `P-${tempId}-${key}-${receipt.digest.slice(2, 10)}`);

      append({
        id: nextEventId(),
        at: receipt.at,
        tempId,
        type: "signature",
        proposalId: key,
        market: proposal.assessment.question,
        state: "signed",
        digest: receipt.digest,
        demo: receipt.demo,
        note: DEMO_SIGNATURE_NOTICE,
      });
      append({
        id: nextEventId(),
        at: receipt.at + 1,
        tempId,
        type: "financial_result",
        positionId: filled.positionId,
        market: filled.market,
        outcome: filled.outcome,
        shares: filled.shares,
        costCents: filled.priceCents,
        markCents: filled.priceCents,
        settled: false,
        simulated: filled.simulated,
      });
      setStates((s) => ({ ...s, [key]: "signed" }));
    } catch (err) {
      const message =
        err instanceof SignatureRejected
          ? err.message
          : err instanceof Error
            ? err.message
            : "The signature request failed.";
      append({
        id: nextEventId(),
        at: now,
        tempId,
        type: "signature",
        proposalId: key,
        market: proposal.assessment.question,
        state: "rejected",
        digest: proposal.digest,
        demo: true,
        note: message,
      });
      setStates((s) => ({ ...s, [key]: "rejected" }));
      setError(message);
    }
  }

  function onReject(key: string, proposal: (typeof proposals)[number]) {
    const now = Date.now();
    append({
      id: nextEventId(),
      at: now,
      tempId,
      type: "signature",
      proposalId: key,
      market: proposal.assessment.question,
      state: "rejected",
      digest: proposal.digest,
      demo: true,
      note: "Holder declined to sign. The proposal was never filled.",
    });
    setStates((s) => ({ ...s, [key]: "rejected" }));
  }

  return (
    <section className="panel p-4">
      <h2 className="text-base">Copilot proposals</h2>
      <p className="mt-1 text-sm text-ink-muted">
        Copilot proposes and waits. It cannot fill. Each row is one order for one market at one
        price for one size; the most it can lose is exactly what it costs. Your signature is the
        only thing that completes it.
      </p>
      <p className="mt-1 font-mono text-xs text-ink-faint">
        Calibrated edge floor {formatPoints(floor.points)} — {floor.rationale}
      </p>

      {error && (
        <p className="mt-3 border-2 border-tie px-3 py-2 font-mono text-xs text-tie" role="alert">
          {error}
        </p>
      )}

      {proposals.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">
          No proposal is waiting. Nothing in the question set clears the calibrated floor, and
          standing aside is on the record.
        </p>
      ) : (
        <ul className="mt-3 space-y-3">
          {proposals.map((p) => {
            const state = states[p.key] ?? "awaiting_signature";
            const intent = p.verdict.intent;
            const structOpen = openStruct[p.key] ?? false;
            return (
              <li key={p.key} className="border-2 border-line p-3">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-sm">
                    BUY {intent.outcome.toUpperCase()} {intent.shares} @{" "}
                    {formatCents(intent.limitCents)}
                  </span>
                  <span
                    className={cn(
                      "stencil border-2 border-line px-2 py-1 text-ink",
                      state === "signed" && "bg-lime",
                      state === "rejected" && "bg-tie text-white",
                      (state === "awaiting_signature" || state === "requesting") && "bg-amber",
                    )}
                  >
                    {state === "requesting" ? "waiting on wallet" : state.replace("_", " ")}
                  </span>
                </div>
                <div className="mt-1 text-sm">{p.assessment.question}</div>

                <dl className="mt-2 grid grid-cols-2 gap-x-4 font-mono text-xs">
                  <dt className="text-ink-muted">Venue</dt>
                  <dd className="text-right tabular-nums">{formatCents(intent.limitCents)}</dd>
                  <dt className="text-ink-muted">Model</dt>
                  <dd className="text-right tabular-nums">
                    {formatCents(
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

                <button
                  type="button"
                  onClick={() => setOpenStruct((s) => ({ ...s, [p.key]: !structOpen }))}
                  aria-expanded={structOpen}
                  className="stencil mt-3 border-2 border-line px-2 py-1.5"
                >
                  {structOpen ? "hide the struct" : "show the struct you are signing"}
                </button>

                {structOpen && (
                  <div className="mt-2 border-2 border-line bg-sunk p-2">
                    <table className="w-full font-mono text-[11px]">
                      <tbody>
                        {typedDataRows(p.typedData).map((row) => (
                          <tr key={row.key} className="align-top">
                            <th
                              scope="row"
                              className="py-0.5 pr-3 text-left font-normal text-ink-muted"
                            >
                              {row.key}
                            </th>
                            <td className="break-all py-0.5 text-right">{row.value}</td>
                          </tr>
                        ))}
                        <tr>
                          <th
                            scope="row"
                            className="py-0.5 pr-3 text-left font-normal text-ink-muted"
                          >
                            digest
                          </th>
                          <td className="break-all py-0.5 text-right">{p.digest}</td>
                        </tr>
                      </tbody>
                    </table>
                    <p className="mt-2 font-mono text-[11px] text-ink-muted">
                      This authorises one order at one price for one size and nothing else. It
                      cannot move funds, transfer anything, or borrow.
                    </p>
                  </div>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void onSign(p.key, p)}
                    disabled={state === "requesting" || state === "signed"}
                    className="stencil border-2 border-line bg-lime px-3 py-2 text-ink disabled:bg-sunk disabled:text-ink-faint"
                  >
                    {state === "signed" ? "signed" : "sign with your wallet"}
                  </button>
                  <button
                    type="button"
                    onClick={() => onReject(p.key, p)}
                    disabled={state === "requesting" || state === "signed"}
                    className="stencil border-2 border-line bg-paper px-3 py-2 disabled:text-ink-faint"
                  >
                    decline
                  </button>
                </div>
                <p className="mt-2 font-mono text-[11px] text-ink-faint">
                  {demoWallet.label}. {DEMO_SIGNATURE_NOTICE} The app holds no key and has no
                  withdrawal path.
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
