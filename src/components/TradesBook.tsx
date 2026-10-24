import { useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import { signedMoney } from "@/domain/agent-card";
import { foldCareer } from "@/domain/career";
import { foldFinancial, formatCents, formatUsd } from "@/domain/financial";
import { foldRoster } from "@/domain/roster";
import { DESK_TITLE, type Desk, type EmploymentEvent } from "@/domain/events";
import { adjudicationEvent, contextFor, edgeFloorFor } from "@/domain/desk";
import {
  adjudicate,
  fill,
  parseIntent,
  REFUSAL_LABEL,
  type RefusalReason,
} from "@/domain/supervisor";
import { padTokenId } from "@/domain/token";
import { formatQty } from "@/domain/live-marks";
import { useLedger } from "@/lib/ledger";
import { ProposalsTable } from "@/components/ProposalsTable";
import { VenueReconciliation } from "@/components/VenueReconciliation";
import { useReferenceNow } from "@/lib/now";
import { stampUtc } from "@/components/EmploymentRecordTable";
import { cn } from "@/lib/utils";

interface OpenRow {
  readonly tempId: number;
  readonly positionId: string;
  readonly market: string;
  readonly outcome: "yes" | "no";
  readonly shares: number;
  readonly costCents: number;
  readonly markCents: number | null;
  readonly desk: Desk;
}

function reasonText(reason: string): string {
  return REFUSAL_LABEL[reason as RefusalReason] ?? reason;
}

export interface ClosedTradeRow {
  readonly tempId: number;
  readonly positionId: string;
  readonly market: string;
  readonly shares: number;
  readonly costUsd: number;
  readonly pnlUsd: number | null;
}

/** The trade book: open positions, closed trades, proposals, mandate and activity. */
export function TradesBook({ closed }: { closed: readonly ClosedTradeRow[] }) {
  const { events, append, nextEventId } = useLedger();
  const { now } = useReferenceNow();
  const nowMs = now ?? 0;
  const [notice, setNotice] = useState<string | null>(null);

  const roster = useMemo(() => foldRoster(events), [events]);

  const open = useMemo<readonly OpenRow[]>(() => {
    const rows: OpenRow[] = [];
    for (const entry of roster) {
      const career = foldCareer(entry.tempId, events);
      const book = foldFinancial(entry.tempId, events);
      for (const p of book.positions) {
        if (p.settled || p.outcome === null) continue;
        rows.push({
          tempId: entry.tempId,
          positionId: p.positionId,
          market: p.market,
          outcome: p.outcome,
          shares: p.shares,
          costCents: p.costCents,
          markCents: p.markCents,
          desk: career.currentDesk ?? "research_ii",
        });
      }
    }
    return rows.sort((a, b) => a.tempId - b.tempId || a.positionId.localeCompare(b.positionId));
  }, [roster, events]);

  const excluded = open.filter((r) => r.markCents === null);
  // One book: every position was bought with the holder's own money.
  const books = [((): { book: string; rows: typeof open; priced: typeof open; cost: number; marked: number; unrealised: number } => {
    const rows = open;
    const priced = rows.filter((r) => r.markCents !== null);
    const cost = priced.reduce((s, r) => s + r.shares * r.costCents, 0);
    const marked = priced.reduce((s, r) => s + r.shares * (r.markCents ?? 0), 0);
    return { book: "live", rows, priced, cost, marked, unrealised: marked - cost };
  })()];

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
    // Results are written only by the server from what the venue reports.
    setNotice("Closing happens at the venue. The result appears here once the venue reports the fill.");
    if (row.markCents !== null) return;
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
      setNotice(`Close refused: ${reasonText(verdict.reason)}: ${verdict.detail}`);
      return;
    }
    if (verdict.kind === "proposal_only") {
      setNotice(
        "The Copilot desk may only propose. The close is on the record as a proposal.",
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
    });
    setNotice(
      `Closed ${row.shares} ${row.outcome.toUpperCase()} at ${formatCents(filled.priceCents)}. The adjudication and the result are both on the record.`,
    );
  }

  function activityLine(event: EmploymentEvent): { text: string; refused: boolean } {
    switch (event.type) {
      case "adjudication":
        return {
          text:
            event.outcome === "refused"
              ? `REFUSED: ${event.market}: ${reasonText(event.reason)}: ${event.detail}`
              : `supervisor ${event.outcome.replace("_", " ")}: ${event.market}: ${event.detail}`,
          refused: event.outcome === "refused",
        };
      case "signature":
        return {
          text: `signature ${event.state}: ${event.market}, digest ${event.digest.slice(0, 18)}…${event.demo ? " (demo signature, not a real authorisation)" : ""}`,
          refused: false,
        };
      case "financial_result":
        return {
          text: `${event.settled ? "closed" : "filled"}: ${event.market} ${(event.outcome ?? "spot").toUpperCase()} ${event.shares} at ${formatCents(event.costCents)}, mark ${event.markCents === null ? "unpriced" : formatCents(event.markCents)}`,
          refused: false,
        };
      default:
        return { text: event.type, refused: false };
    }
  }

  return (
    <section id="every-trade" className="mt-8 scroll-mt-20">
      <h2 className="text-2xl">Every trade</h2>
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
              REAL MONEY: your own funds at the venue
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
            <table className="stack-sm w-full sm:min-w-[52rem] border-collapse text-left">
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
        <h2 className="text-xl">Closed trades</h2>
        {closed.length === 0 ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">No closed trade on the record yet.</p>
        ) : (
          <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
            <table className="stack-sm w-full sm:min-w-[34rem] border-collapse text-left">
              <thead>
                <tr className="border-b-2 border-line">
                  {["temp", "market", "shares", "cost", "p&l"].map((h) => (
                    <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {closed.map((t) => (
                  <tr key={`${t.tempId}-${t.positionId}`} className="border-b-2 border-line-soft">
                    <td className="px-3 py-2 font-mono text-xs">
                      <Link to="/temps/$id" params={{ id: String(t.tempId) }} className="underline underline-offset-2">
                        {padTokenId(t.tempId)}
                      </Link>
                    </td>
                    <td className="px-3 py-2 text-sm">{t.market}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{formatQty(t.shares)}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{formatUsd(t.costUsd)}</td>
                    <td className="px-3 py-2 font-mono text-xs tabular-nums">{signedMoney(t.pnlUsd)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Waiting proposals</h2>
        <p className="mt-3 font-mono text-xs text-ink-muted">
          Nothing here is ever signed in your wallet. Proposals are approved on the{" "}
          <Link to="/dashboard" hash="proposals" className="underline">
            Proposals
          </Link>{" "}
          section of My Desk or from the email, or placed automatically when Automatic is on.
        </p>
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
    </section>
  );
}
