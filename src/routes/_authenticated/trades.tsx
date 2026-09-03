import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { foldCareer } from "@/domain/career";
import { foldBooks, formatCents, formatUsd } from "@/domain/financial";
import { foldRoster } from "@/domain/roster";
import { DESK_TITLE, type Desk, type EmploymentEvent } from "@/domain/events";
import { copilotProposals, type OrderProposal } from "@/domain/proposal";
import { adjudicationEvent, contextFor, edgeFloorFor } from "@/domain/desk";
import {
  adjudicate,
  approveWithSignature,
  fill,
  parseIntent,
  REFUSAL_LABEL,
  type RefusalReason,
} from "@/domain/supervisor";
import { buildOrderTypedData, orderDigest, typedDataRows } from "@/domain/signing";
import { liveWallet, NO_WALLET_NOTICE, SignatureRejected } from "@/lib/wallet";
import { padTokenId } from "@/domain/token";
import { useLedger } from "@/lib/ledger";
import { ProposalsTable } from "@/components/ProposalsTable";
import { VenueReconciliation } from "@/components/VenueReconciliation";
import { useReferenceNow } from "@/lib/now";
import { stampUtc } from "@/components/EmploymentRecordTable";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/trades")({
  head: () => ({
    meta: [
      { title: "Trades" },
      {
        name: "description",
        content:
          "What the roster holds and what it has done: open positions, proposals awaiting your signature, every adjudication on the record, and the mandate each Floor TEMP is working inside.",
      },
      { property: "og:title", content: "Trades — the live book" },
      {
        property: "og:description",
        content:
          "Open positions, worst case stated exactly, and every close routed through the Risk Supervisor. Nothing here can fill without adjudication.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TradesPage,
});

interface OpenRow {
  readonly tempId: number;
  readonly positionId: string;
  readonly market: string;
  readonly outcome: "yes" | "no";
  readonly shares: number;
  readonly costCents: number;
  readonly markCents: number | null;
  readonly simulated: boolean;
  readonly desk: Desk;
}

function reasonText(reason: string): string {
  return REFUSAL_LABEL[reason as RefusalReason] ?? reason;
}

function TradesPage() {
  const { events, append, nextEventId } = useLedger();
  const { now } = useReferenceNow();
  const nowMs = now ?? 0;
  const [notice, setNotice] = useState<string | null>(null);
  const [signState, setSignState] = useState<Record<string, "signed" | "rejected">>({});
  const [openStruct, setOpenStruct] = useState<Record<string, boolean>>({});

  const roster = useMemo(() => foldRoster(events), [events]);

  const open = useMemo<readonly OpenRow[]>(() => {
    const rows: OpenRow[] = [];
    for (const entry of roster) {
      const career = foldCareer(entry.tempId, events);
      const books = foldBooks(entry.tempId, events);
      for (const p of [...books.paper.positions, ...books.live.positions]) {
        if (p.settled || p.outcome === null) continue;
        rows.push({
          tempId: entry.tempId,
          positionId: p.positionId,
          market: p.market,
          outcome: p.outcome,
          shares: p.shares,
          costCents: p.costCents,
          markCents: p.markCents,
          simulated: p.simulated,
          desk: career.currentDesk ?? "paper",
        });
      }
    }
    return rows.sort((a, b) => a.tempId - b.tempId || a.positionId.localeCompare(b.positionId));
  }, [roster, events]);

  const excluded = open.filter((r) => r.markCents === null);
  // The two books are never added together. A simulated fill is paper money.
  const books = (["paper", "live"] as const).map((book) => {
    const rows = open.filter((r) => (r.simulated ? "paper" : "live") === book);
    const priced = rows.filter((r) => r.markCents !== null);
    const cost = priced.reduce((s, r) => s + r.shares * r.costCents, 0);
    const marked = priced.reduce((s, r) => s + r.shares * (r.markCents ?? 0), 0);
    return { book, rows, priced, cost, marked, unrealised: marked - cost };
  });

  const proposals = useMemo<readonly OrderProposal[]>(
    () =>
      roster
        .flatMap((entry) => copilotProposals(entry.tempId, events))
        .sort((a, b) => b.at - a.at),
    [roster, events],
  );

  const mandates = useMemo(() => {
    return roster
      .map((entry) => {
        const career = foldCareer(entry.tempId, events);
        const assignment = career.openAssignments.find((a) => a.desk === "floor");
        if (!assignment) return null;
        return {
          tempId: entry.tempId,
          title: assignment.title,
          drawdownCeilingBps: assignment.mandateDrawdownBps,
          drawdownUsedBps: Math.round(
            assignment.mandateDrawdownBps * (career.drawdownVsMandate ?? 0),
          ),
          turnoverCeilingTurns: assignment.mandateTurnoverTurns,
          turnoverUsedTurns:
            Math.round(assignment.mandateTurnoverTurns * (career.turnoverVsMandate ?? 0) * 100) /
            100,
        };
      })
      .filter((m): m is NonNullable<typeof m> => m !== null);
  }, [roster, events]);

  const activity = useMemo(() => {
    return events
      .filter(
        (e) =>
          e.type === "adjudication" || e.type === "signature" || e.type === "financial_result",
      )
      .sort((a, b) => a.at - b.at)
      .slice(-40);
  }, [events]);

  /**
   * A close is an order like any other: assessment -> typed intent -> schema
   * parse -> adjudicate -> (fill | proposal). There is no path to a fill that
   * skips adjudication, and this close is not an exception.
   */
  function takeProfit(row: OpenRow) {
    if (row.markCents === null) return;
    const at = Date.now();
    const floor = edgeFloorFor(row.tempId, events);
    const parsed = parseIntent({
      kind: "sell",
      tempId: row.tempId,
      market: row.market,
      // The holdings check keys on this, and the book keys holdings by position.
      questionId: row.positionId,
      outcome: row.outcome,
      limitCents: row.markCents,
      shares: row.shares,
      edgePoints: row.markCents - row.costCents,
      rationale: `close at the current mark ${row.markCents}c against ${row.costCents}c paid`,
    });

    if (!parsed.ok) {
      setNotice(`The close never reached the rules: ${parsed.reason}`);
      return;
    }

    const ctx = contextFor(row.tempId, events, row.desk, at);
    const verdict = adjudicate(parsed.intent, ctx, at);
    append(
      adjudicationEvent(
        nextEventId(),
        at,
        row.tempId,
        row.desk,
        row.market,
        verdict,
        floor.points,
      ),
    );

    if (verdict.kind === "refused") {
      setNotice(`Close refused — ${reasonText(verdict.reason)}: ${verdict.detail}`);
      return;
    }
    if (verdict.kind === "proposal_only") {
      setNotice(
        "The Copilot desk may only propose. The close is on the record as a proposal and waits for your signature.",
      );
      return;
    }
    if (verdict.kind === "stood_aside") {
      setNotice("Stood aside. Nothing was placed.");
      return;
    }

    const filled = fill(verdict, row.positionId);
    append({
      id: nextEventId(),
      at: at + 1,
      tempId: row.tempId,
      type: "financial_result",
      positionId: row.positionId,
      market: row.market,
      outcome: row.outcome,
      shares: row.shares,
      costCents: row.costCents,
      markCents: filled.priceCents,
      settled: true,
      simulated: filled.simulated,
    });
    setNotice(
      `Closed ${row.shares} ${row.outcome.toUpperCase()} at ${formatCents(filled.priceCents)}. The adjudication and the result are both on the record.`,
    );
  }

  async function signProposal(p: OrderProposal) {
    setNotice(null);
    const typedData = buildOrderTypedData({
      market: p.market,
      questionId: p.proposalId,
      outcome: p.outcome,
      side: "buy",
      shares: p.shares,
      priceCents: p.limitCents,
      tempId: p.tempId,
      nowMs: p.at,
      ttlMs: 6 * 60 * 60 * 1000,
      nonce: p.shares,
    });
    const at = Date.now();
    const floor = edgeFloorFor(p.tempId, events);
    const parsed = parseIntent({
      kind: "buy",
      tempId: p.tempId,
      market: p.market,
      questionId: p.proposalId,
      outcome: p.outcome,
      limitCents: p.limitCents,
      shares: p.shares,
      edgePoints: p.edgePoints,
      rationale: p.rationale,
    });
    if (!parsed.ok) {
      setNotice(`The order never reached the rules: ${parsed.reason}`);
      return;
    }
    const ctx = contextFor(p.tempId, events, "copilot", at);
    const verdict = adjudicate(parsed.intent, ctx, at);
    append(
      adjudicationEvent(nextEventId(), at, p.tempId, "copilot", p.market, verdict, floor.points),
    );
    if (verdict.kind !== "proposal_only") {
      setNotice(
        verdict.kind === "refused"
          ? `Refused — ${reasonText(verdict.reason)}: ${verdict.detail}`
          : "The supervisor did not clear this to propose.",
      );
      setSignState((s) => ({ ...s, [p.proposalId]: "rejected" }));
      return;
    }

    try {
      const receipt = await liveWallet.signTypedData(typedData, at);
      const approved = approveWithSignature(verdict, receipt);
      const filled = fill(approved, `${p.proposalId}-fill`);
      append({
        id: nextEventId(),
        at: receipt.at,
        tempId: p.tempId,
        type: "signature",
        proposalId: p.proposalId,
        market: p.market,
        state: "signed",
        digest: receipt.digest,
        demo: receipt.demo,
        note: "signed by the holder's own wallet",
      });
      append({
        id: nextEventId(),
        at: receipt.at + 1,
        tempId: p.tempId,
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
      setSignState((s) => ({ ...s, [p.proposalId]: "signed" }));
    } catch (err) {
      const message =
        err instanceof SignatureRejected
          ? err.message
          : err instanceof Error
            ? err.message
            : "The signature request failed.";
      append({
        id: nextEventId(),
        at,
        tempId: p.tempId,
        type: "signature",
        proposalId: p.proposalId,
        market: p.market,
        state: "rejected",
        digest: orderDigest(typedData),
        demo: false,
        note: message,
      });
      setSignState((s) => ({ ...s, [p.proposalId]: "rejected" }));
      setNotice(message);
    }
  }

  function rejectProposal(p: OrderProposal) {
    const at = Date.now();
    const typedData = buildOrderTypedData({
      market: p.market,
      questionId: p.proposalId,
      outcome: p.outcome,
      side: "buy",
      shares: p.shares,
      priceCents: p.limitCents,
      tempId: p.tempId,
      nowMs: p.at,
      ttlMs: 6 * 60 * 60 * 1000,
      nonce: p.shares,
    });
    append({
      id: nextEventId(),
      at,
      tempId: p.tempId,
      type: "signature",
      proposalId: p.proposalId,
      market: p.market,
      state: "rejected",
      digest: orderDigest(typedData),
      demo: true,
      note: "Holder declined to sign. The proposal was never filled.",
    });
    setSignState((s) => ({ ...s, [p.proposalId]: "rejected" }));
  }

  function activityLine(event: EmploymentEvent): { text: string; refused: boolean } {
    switch (event.type) {
      case "adjudication":
        return {
          text:
            event.outcome === "refused"
              ? `REFUSED — ${event.market}: ${reasonText(event.reason)} — ${event.detail}`
              : `supervisor ${event.outcome.replace("_", " ")} — ${event.market}: ${event.detail}`,
          refused: event.outcome === "refused",
        };
      case "signature":
        return {
          text: `signature ${event.state} — ${event.market}, digest ${event.digest.slice(0, 18)}…${event.demo ? " (demo signature, not a real authorisation)" : ""}`,
          refused: false,
        };
      case "financial_result":
        return {
          text: `${event.settled ? "closed" : "filled"} — ${event.market} ${(event.outcome ?? "spot").toUpperCase()} ${event.shares} at ${formatCents(event.costCents)}, mark ${event.markCents === null ? "unpriced" : formatCents(event.markCents)}${event.simulated ? " (SIMULATED)" : ""}`,
          refused: false,
        };
      default:
        return { text: event.type, refused: false };
    }
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">Trades</h1>
      <p className="mt-2 max-w-3xl text-sm">
        What the roster holds and what it has done, folded from the record. There is no borrowing
        and no shorting at this venue, so the most a position can lose is exactly what it cost. That
        is a fact, not a risk estimate.
      </p>

      {notice && (
        <p
          className="mt-4 border-2 border-line bg-sunk px-3 py-2 font-mono text-xs"
          role="status"
        >
          {notice}
        </p>
      )}

      {excluded.length > 0 && (
        <div className="mt-4 border-2 border-tie p-3" role="note">
          <p className="stencil text-tie">valuation incomplete</p>
          <p className="mt-1 text-sm">
            {excluded.length} open position{excluded.length === 1 ? " has" : "s have"} no usable
            mark and {excluded.length === 1 ? "is" : "are"} excluded from every total below. Cost is
            never substituted for an unknown mark.
          </p>
          <ul className="mt-1 font-mono text-[11px] text-ink-muted">
            {excluded.map((r) => (
              <li key={r.positionId}>
                {padTokenId(r.tempId)} · {r.positionId} · {r.market}
              </li>
            ))}
          </ul>
        </div>
      )}

      <VenueReconciliation />

      <section className="mt-6">
        <h2 className="text-xl">Open positions</h2>
        {books.map((b) => (
          <div key={b.book} className="mt-3">
            <div className="stencil text-ink-muted">
              {b.book === "paper" ? "PAPER BOOK — simulated fills, real prices" : "LIVE BOOK — real money"}
            </div>
            <div className="mt-1 grid grid-cols-1 gap-[2px] border-2 border-line bg-line sm:grid-cols-3">
              {[
                { label: "cost of priced positions", value: formatUsd(b.cost / 100) },
                { label: "marked value", value: formatUsd(b.marked / 100) },
                { label: "unrealised", value: formatUsd(b.unrealised / 100, true) },
              ].map((tile) => (
                <div key={tile.label} className="bg-paper p-3">
                  <div className="stencil text-ink-muted">{tile.label}</div>
                  <div className="mt-1 font-mono text-lg tabular-nums">
                    {b.priced.length === 0 ? "no position" : tile.value}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}

        {open.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">
            The roster holds nothing open. Nothing to value.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
            <table className="w-full min-w-[52rem] border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-line">
                  {[
                    "temp",
                    "market",
                    "outcome",
                    "shares",
                    "cost",
                    "mark",
                    "unrealised",
                    "close",
                  ].map((h) => (
                    <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {open.map((r) => {
                  const unreal =
                    r.markCents === null ? null : (r.shares * (r.markCents - r.costCents)) / 100;
                  return (
                    <tr key={r.positionId} className="border-b-2 border-line-soft align-top">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">
                        <Link
                          to="/temps/$id"
                          params={{ id: String(r.tempId) }}
                          className="underline underline-offset-2"
                        >
                          {padTokenId(r.tempId)}
                        </Link>
                      </td>
                      <td className="px-3 py-2 text-sm">
                        {r.market}
                        {r.simulated && (
                          <span className="stencil ml-2 border-2 border-line bg-sunk px-1 py-0.5">
                            simulated
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs uppercase">{r.outcome}</td>
                      <td className="px-3 py-2 font-mono text-xs tabular-nums">{r.shares}</td>
                      <td className="px-3 py-2 font-mono text-xs tabular-nums">
                        {formatCents(r.costCents)}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs tabular-nums">
                        {r.markCents === null ? "unpriced" : formatCents(r.markCents)}
                      </td>
                      <td className="px-3 py-2 font-mono text-xs tabular-nums">
                        {unreal === null ? "unpriced" : formatUsd(unreal, true)}
                      </td>
                      <td className="px-3 py-2">
                        {r.markCents === null ? (
                          <span className="font-mono text-[11px] text-ink-muted">
                            no usable mark to close at
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => takeProfit(r)}
                            className="stencil border-2 border-line bg-lime px-2 py-1.5 text-ink"
                          >
                            close at {formatCents(r.markCents)}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 max-w-3xl font-mono text-[11px] text-ink-faint">
          A close is an order: assessment, typed intent, schema parse, adjudication, then a fill or
          a proposal. A refused close is appended to the record and said so here.
        </p>
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Awaiting signature</h2>
        {proposals.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">
            No proposal is waiting. Nothing in the record is asking for a signature.
          </p>
        ) : (
          <ul className="mt-3 space-y-3">
            {proposals.map((p) => {
              const state = signState[p.proposalId];
              const structOpen = openStruct[p.proposalId] ?? false;
              const typedData = buildOrderTypedData({
                market: p.market,
                questionId: p.proposalId,
                outcome: p.outcome,
                side: "buy",
                shares: p.shares,
                priceCents: p.limitCents,
                tempId: p.tempId,
                nowMs: p.at,
                ttlMs: 6 * 60 * 60 * 1000,
                nonce: p.shares,
              });
              return (
                <li key={p.proposalId} className="panel p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="font-mono text-sm">
                      BUY {p.outcome.toUpperCase()} {p.shares} @ {formatCents(p.limitCents)}
                    </span>
                    <span
                      className={cn(
                        "stencil border-2 border-line px-2 py-1",
                        state === "signed" && "bg-lime text-ink",
                        state === "rejected" && "bg-tie text-white",
                        !state && "bg-amber text-ink",
                      )}
                    >
                      {state ?? "awaiting signature"}
                    </span>
                  </div>
                  <div className="mt-1 text-sm">{p.market}</div>
                  <p className="mt-1 font-mono text-xs">
                    <Link
                      to="/temps/$id"
                      params={{ id: String(p.tempId) }}
                      className="underline underline-offset-2"
                    >
                      {padTokenId(p.tempId)}
                    </Link>{" "}
                    · raised {stampUtc(p.at)}
                  </p>
                  <p className="mt-2 font-mono text-xs">
                    The most this can lose is exactly {formatUsd((p.shares * p.limitCents) / 100)} —{" "}
                    {p.shares} shares at {formatCents(p.limitCents)}. There is no borrowing and no
                    shorting here, so that figure is the cost, not an estimate.
                  </p>

                  <button
                    type="button"
                    onClick={() =>
                      setOpenStruct((s) => ({ ...s, [p.proposalId]: !structOpen }))
                    }
                    aria-expanded={structOpen}
                    className="stencil mt-3 border-2 border-line px-2 py-1.5"
                  >
                    {structOpen ? "hide the struct" : "show the struct you are signing"}
                  </button>
                  {structOpen && (
                    <div className="mt-2 overflow-x-auto border-2 border-line bg-sunk p-2">
                      <table className="w-full font-mono text-[11px]">
                        <tbody>
                          {typedDataRows(typedData).map((row) => (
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
                        </tbody>
                      </table>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void signProposal(p)}
                      disabled={state === "signed"}
                      className="stencil border-2 border-line bg-lime px-3 py-2 text-ink disabled:bg-sunk disabled:text-ink-faint"
                    >
                      {state === "signed" ? "signed" : "sign with your wallet"}
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectProposal(p)}
                      disabled={state === "signed"}
                      className="stencil border-2 border-line bg-paper px-3 py-2 disabled:text-ink-faint"
                    >
                      decline
                    </button>
                  </div>
                  <p className="mt-2 font-mono text-[11px] text-ink-faint">
                    {liveWallet.label}. {NO_WALLET_NOTICE}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Mandate</h2>
        {mandates.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">
            No TEMP is on a Floor assignment, so no standing mandate is running.
          </p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {mandates.map((m) => (
              <div key={m.tempId} className="panel p-4">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-sm">{padTokenId(m.tempId)}</span>
                  <span className="stencil text-ink-muted">{DESK_TITLE.floor}</span>
                </div>
                <p className="mt-1 text-sm">{m.title}</p>
                <dl className="mt-2 grid grid-cols-2 gap-x-4 font-mono text-xs">
                  <dt className="text-ink-muted">drawdown used / ceiling</dt>
                  <dd className="text-right tabular-nums">
                    {m.drawdownUsedBps}bp / {m.drawdownCeilingBps}bp
                  </dd>
                  <dt className="text-ink-muted">turnover used / ceiling</dt>
                  <dd className="text-right tabular-nums">
                    {m.turnoverUsedTurns.toFixed(2)} / {m.turnoverCeilingTurns.toFixed(2)} turns
                  </dd>
                </dl>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Activity</h2>
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Newest last. Refusals are on the record with their stated reason: a refusal is the
          supervisor working.
        </p>
        <ol className="mt-3 border-2 border-line bg-paper">
          {activity.map((event) => {
            const line = activityLine(event);
            return (
              <li
                key={event.id}
                className="border-b-2 border-line-soft px-3 py-2 font-mono text-xs last:border-b-0"
              >
                <span className="text-ink-muted tabular-nums">{stampUtc(event.at)}</span>{" "}
                <span className="text-ink-muted">{padTokenId(event.tempId)}</span>{" "}
                <span className={cn(line.refused && "font-bold text-tie")}>{line.text}</span>
              </li>
            );
          })}
          {activity.length === 0 && (
            <li className="px-3 py-3 text-sm text-ink-muted">Nothing on the record yet.</li>
          )}
        </ol>
      </section>

      <ProposalsTable nowMs={nowMs} />

      <p className="mt-8 font-mono text-[11px] text-ink-faint">
        Figures read the current book at{" "}
        {now === null ? "an instant that is still being read" : stampUtc(nowMs)}.
      </p>
    </main>
  );
}
