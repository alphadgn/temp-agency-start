import { useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { exposureSummary } from "@/lib/reconcile.functions";
import { foldCareer } from "@/domain/career";
import type { AdjudicationEvent, EmploymentEvent } from "@/domain/events";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { padTokenId } from "@/domain/token";
import { foldRoster } from "@/domain/roster";
import { edgeFloorFor } from "@/domain/desk";
import { EMPTY_BOARD, useDeskBoard } from "@/lib/board";
import { formatModelCents, formatPoints, formatTimeRemaining } from "@/domain/pricing";
import { REFUSAL_LABEL, type RefusalReason } from "@/domain/supervisor";
import { useLedger } from "@/lib/ledger";
import { stampUtc } from "@/components/EmploymentRecordTable";
import { cn } from "@/lib/utils";
import { DisarmEverything } from "@/components/DisarmEverything";
import { SectionTabs } from "@/components/SectionTabs";

/** Machine reason codes read as words on the page. */
function reasonText(reason: string): string {
  return REFUSAL_LABEL[reason as RefusalReason] ?? reason;
}

export const Route = createFileRoute("/_authenticated/risk")({
  head: () => ({
    meta: [
      { title: "Risk Centre: TEMP Agency" },
      {
        name: "description",
        content:
          "The Risk Supervisor's rules, each mandate's ceilings and usage, and every adjudication on the record: approvals, proposals and refusals with their stated reasons.",
      },
      { property: "og:title", content: "Risk Centre: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Every order passes the supervisor: assessment, typed intent, schema parse, adjudication. Refusals are on the record.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: RiskPage,
});

const RULES: readonly { rule: string; detail: string }[] = [
  {
    rule: "Rank and desk permit the action at all",
    detail:
      "Research and Training place nothing. Copilot may only propose. A rank that has not reached a desk cannot act on it.",
  },
  {
    rule: "Size against remaining turnover",
    detail:
      "The order's notional in book turns must fit inside what is left of the turnover ceiling.",
  },
  {
    rule: "Resulting exposure against the drawdown ceiling",
    detail:
      "Worst case is exactly what the position costs, expressed in basis points of the book, and must fit under the remaining drawdown ceiling.",
  },
  {
    rule: "Edge at or above the calibrated floor",
    detail:
      "Base floor is 6.0pt. A losing closed book demands a bigger edge; a winning one accepts a smaller one, never below 4.0pt.",
  },
  {
    rule: "Price sanity",
    detail: "A quote outside 1c-99c is refused.",
  },
  {
    rule: "Sell only what is held",
    detail:
      "Never more than the holding. There is no borrow on a prediction share, so no short and no leverage can be expressed.",
  },
  {
    rule: "A settled or expired market is refused",
    detail: "The supervisor is given the expiry and the settlement state and checks both.",
  },
];

function isAdjudication(e: EmploymentEvent): e is AdjudicationEvent {
  return e.type === "adjudication";
}

function RiskPage() {
  const { events } = useLedger();
  const [onlyRefusals, setOnlyRefusals] = useState(false);

  const adjudications = useMemo(
    () => [...events].filter(isAdjudication).sort((a, b) => b.at - a.at),
    [events],
  );
  const refusals = adjudications.filter(
    (a) => a.outcome === "refused" || a.outcome === "malformed",
  );
  const shown = (onlyRefusals ? refusals : adjudications).slice(0, 60);

  const mandates = useMemo(
    () =>
      foldRoster(events).map((t) => {
        const career = foldCareer(t.tempId, events);
        const floor = edgeFloorFor(t.tempId, events);
        return { temp: t, career, floor };
      }),
    [events],
  );

  const board = useDeskBoard();
  const fetchExposure = useServerFn(exposureSummary);
  const exposure = useQuery({
    queryKey: ["exposure"],
    queryFn: () => fetchExposure(),
    refetchInterval: 120_000,
  });
  const modelRows = (board.data?.priceable ?? []).map((m) => m.assessment);

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <SectionTabs section="how" />
      <h1 className="text-2xl">Risk Centre</h1>
      <p className="mt-2 max-w-3xl text-sm text-ink-muted">
        Every order runs the same path: assessment, typed intent, schema parse, adjudication, then a
        fill or a proposal. There is no path to a fill that skips the supervisor. Refusals are
        appended to the record like anything else, because a refusal is evidence the supervisor is
        working.
      </p>
      <p className="mt-3 max-w-3xl text-sm text-ink-muted">
        Account live limits, permissions, and activation are on <Link to="/live-trading" className="underline">Live Trading Settings</Link>. This page is the supervisor record.
      </p>

      {(board.data?.implausible.length ?? 0) > 0 && (
        <section className="mt-8">
          <h2 className="text-xl">Implausible edge: inspect, do not trade</h2>
          <p className="mt-1 max-w-3xl text-sm text-ink-muted">
            An edge above 25 points on a live market is a measurement fault, not a find. These
            markets were refused outright and can never produce an order. They are listed so the
            data behind them can be checked.
          </p>
          <div className="mt-3 overflow-x-auto border-2 border-line">
            <table className="w-full min-w-[42rem] border-collapse font-mono text-xs">
              <thead className="border-b-2 border-line bg-sunk text-left">
                <tr>
                  <th scope="col" className="p-2 font-normal">Question</th>
                  <th scope="col" className="p-2 text-right font-normal">Model</th>
                  <th scope="col" className="p-2 text-right font-normal">Bid</th>
                  <th scope="col" className="p-2 text-right font-normal">Mid</th>
                  <th scope="col" className="p-2 text-right font-normal">Ask</th>
                  <th scope="col" className="p-2 text-right font-normal">Edge</th>
                  <th scope="col" className="p-2 text-right font-normal">To expiry</th>
                </tr>
              </thead>
              <tbody>
                {board.data!.implausible.map((row) => (
                  <tr key={row.marketId} className="border-b-2 border-line-soft last:border-b-0">
                    <td className="p-2">{row.question}</td>
                    <td className="p-2 text-right tabular-nums">{row.modelYesCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums">{row.bidCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums">{row.midCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums">{row.askCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums text-tie">
                      {row.edgePoints.toFixed(1)}pt
                    </td>
                    <td className="p-2 text-right tabular-nums">{row.hoursToExpiry.toFixed(1)}h</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className="text-xl">Concentration: exposure by symbol and by bucket</h2>
        <p className="mt-1 max-w-3xl text-sm text-ink-muted">
          A bucket is one symbol and one settlement date. Six barriers on the same BTC expiry are
          one opinion about BTC volatility, not six edges, so they are capped together. Resting size
          is shown apart from what is owned: an order resting at the venue commits capital but does
          not own a share.
        </p>
        {exposure.isLoading ? (
          <p className="mt-3 font-mono text-xs text-ink-muted">Reading exposure.</p>
        ) : exposure.data && (exposure.data.bySymbol.length > 0 || exposure.data.byBucket.length > 0) ? (
          <div className="mt-3 grid grid-cols-1 gap-[2px] border-2 border-line bg-line md:grid-cols-2">
            {[
              { title: "By symbol", lines: exposure.data.bySymbol },
              { title: "By bucket", lines: exposure.data.byBucket },
            ].map((group) => (
              <div key={group.title} className="bg-paper p-3">
                <h3 className="font-mono text-sm">{group.title}</h3>
                <table className="mt-2 w-full border-collapse font-mono text-xs">
                  <tbody>
                    {group.lines.length === 0 ? (
                      <tr>
                        <td className="py-1 text-ink-muted">nothing committed</td>
                      </tr>
                    ) : (
                      group.lines.map((line) => (
                        <tr key={line.key} className="border-b-2 border-line-soft last:border-b-0">
                          <td className="py-1">{line.label}</td>
                          <td className="py-1 text-right tabular-nums">
                            ${(line.ownedCents / 100).toFixed(2)} owned
                          </td>
                          <td className="py-1 text-right tabular-nums text-ink-muted">
                            ${(line.restingCents / 100).toFixed(2)} resting
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        ) : (
          <p className="mt-3 text-sm">Nothing is committed at the venue.</p>
        )}
      </section>

      <section className="mt-8">
        <h2 className="text-xl">The rules</h2>
        <div className="mt-3 grid grid-cols-1 gap-[2px] border-2 border-line bg-line md:grid-cols-2">
          {RULES.map((r) => (
            <div key={r.rule} className="bg-paper p-3">
              <h3 className="font-mono text-sm">{r.rule}</h3>
              <p className="mt-1 text-sm text-ink-muted">{r.detail}</p>
            </div>
          ))}
        </div>
        <p className="mt-2 font-mono text-xs text-ink-faint">
          There is no withdrawal rule because there is no withdrawal intent. The intent union can
          say buy, sell what is held, or stand aside: nothing else is expressible.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-xl">Mandate ceilings and usage</h2>
        <div className="mt-3 overflow-x-auto border-2 border-line">
          <table className="w-full min-w-[46rem] border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line bg-sunk text-left">
                <th scope="col" className="p-2 font-normal">
                  TEMP
                </th>
                <th scope="col" className="p-2 font-normal">
                  Rank
                </th>
                <th scope="col" className="p-2 font-normal">
                  Desk
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Drawdown used
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Turnover used
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Edge floor
                </th>
              </tr>
            </thead>
            <tbody>
              {mandates.map(({ temp, career, floor }) => (
                <tr key={temp.tempId} className="border-b-2 border-line-soft last:border-b-0">
                  <td className="p-2">
                    <Link
                      to="/temps/$id"
                      params={{ id: String(temp.tempId) }}
                      className="underline"
                    >
                      {padTokenId(temp.tempId)}
                    </Link>
                  </td>
                  <td className="p-2">{RANK_TITLE[career.rank]}</td>
                  <td className="p-2">{DESK_TITLE[career.currentDesk ?? "research"]}</td>
                  <td className="p-2 text-right tabular-nums">
                    {career.drawdownVsMandate === null
                      ? "no mandate exercised yet"
                      : `${Math.round(400 * career.drawdownVsMandate)}bp of 400bp`}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {career.turnoverVsMandate === null
                      ? "no mandate exercised yet"
                      : `${(3 * career.turnoverVsMandate).toFixed(2)} of 3.00 turns`}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {formatPoints(floor.points)}
                    <span className="block text-[10px] text-ink-faint">
                      {floor.closedCount === 0
                        ? "base floor: no closed book to calibrate from"
                        : `calibrated from ${floor.closedCount} closed position${floor.closedCount === 1 ? "" : "s"}, base ${formatPoints(floor.basePoints)}`}
                    </span>
                    <span className="block text-[10px] text-ink-faint">
                      the binding floor on the board is the greater of this and the strategy's own
                    </span>
                  </td>

                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 font-mono text-xs text-ink-faint">
          Mandate usage is career data, folded from sealed assignments. No profit figure appears on
          this page.
        </p>
      </section>

      <section className="mt-8">
        <h2 className="text-xl">What the model says right now</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Priced from spot, annualised realised volatility measured off the seeded half-hour bars,
          and time remaining. Model prices are in cents against a base 6.0pt floor.
        </p>
        <div className="mt-3 overflow-x-auto border-2 border-line">
          <table className="w-full min-w-[52rem] border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line bg-sunk text-left">
                <th scope="col" className="p-2 font-normal">
                  Question
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Spot
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Realised vol
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Time
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Venue YES
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Model YES
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Edge
                </th>
                <th scope="col" className="p-2 font-normal">
                  Verdict
                </th>
              </tr>
            </thead>
            <tbody>
              {modelRows.map((row) => (
                <tr key={row.questionId} className="border-b-2 border-line-soft last:border-b-0">
                  <td className="p-2">{row.question}</td>
                  <td className="p-2 text-right tabular-nums">
                    {row.spot.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {row.sigma === null ? "unpriced" : `${(row.sigma * 100).toFixed(0)}%/yr`}
                  </td>
                  <td className="p-2 text-right tabular-nums">{formatTimeRemaining(row.tYears)}</td>
                  <td className="p-2 text-right tabular-nums">{row.venueYesCents}c</td>
                  <td className="p-2 text-right tabular-nums">
                    {formatModelCents(row.modelYesCents)}
                  </td>
                  <td className="p-2 text-right tabular-nums">
                    {row.edgePoints === null
                      ? "unpriced"
                      : `${formatPoints(row.edgePoints)} on ${row.outcome.toUpperCase()}`}
                  </td>
                  <td className={cn("p-2", row.actionable ? "text-on" : "text-ink-muted")}>
                    {row.actionable ? "clears the floor" : row.rationale}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {modelRows.length === 0 && (
          <p className="mt-2 font-mono text-xs text-ink-muted">
            {board.isLoading
              ? "Reading the venue."
              : board.error
                ? "The venue read failed."
                : EMPTY_BOARD}
          </p>
        )}
      </section>

      <section className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 className="text-xl">Adjudications</h2>
          <button
            type="button"
            onClick={() => setOnlyRefusals((v) => !v)}
            aria-pressed={onlyRefusals}
            className={cn(
              "stencil border-2 border-line px-2 py-1.5",
              onlyRefusals ? "bg-tie text-white" : "bg-paper text-ink-muted",
            )}
          >
            refusals only ({refusals.length})
          </button>
        </div>
        <p className="mt-1 text-sm text-ink-muted">
          {adjudications.length} verdicts on the record, {refusals.length} of them turned down.
        </p>

        <div className="mt-3 overflow-x-auto border-2 border-line">
          <table className="w-full min-w-[54rem] border-collapse font-mono text-xs">
            <thead>
              <tr className="border-b-2 border-line bg-sunk text-left">
                <th scope="col" className="p-2 font-normal">
                  When
                </th>
                <th scope="col" className="p-2 font-normal">
                  TEMP
                </th>
                <th scope="col" className="p-2 font-normal">
                  Verdict
                </th>
                <th scope="col" className="p-2 font-normal">
                  Reason
                </th>
                <th scope="col" className="p-2 font-normal">
                  Order
                </th>
                <th scope="col" className="p-2 text-right font-normal">
                  Most it can lose
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((a) => {
                const refused = a.outcome === "refused" || a.outcome === "malformed";
                return (
                  <tr
                    key={a.id}
                    className={cn(
                      "border-b-2 border-line-soft align-top last:border-b-0",
                      refused && "bg-tie/10",
                    )}
                  >
                    <td className="whitespace-nowrap p-2 text-ink-muted">{stampUtc(a.at)}</td>
                    <td className="p-2">
                      <Link to="/temps/$id" params={{ id: String(a.tempId) }} className="underline">
                        {padTokenId(a.tempId)}
                      </Link>
                    </td>
                    <td className={cn("p-2", refused ? "text-tie" : "text-ink")}>
                      {refused ? "REFUSED" : a.outcome.replace("_", " ")}
                    </td>
                    <td className="p-2">
                      <span className={cn(refused && "text-tie")}>{reasonText(a.reason)}</span>
                      <div className="text-ink-muted">{a.detail}</div>
                    </td>
                    <td className="p-2">
                      {a.shares === null || a.limitCents === null
                        ? `${a.intentKind.replace("_", " ")}: ${a.market}`
                        : `${a.intentKind.toUpperCase()} ${a.shares} @ ${a.limitCents}c: ${a.market}`}
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {a.maxLossCents === null
                        ? "no position"
                        : `$${(a.maxLossCents / 100).toFixed(2)} exact`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 font-mono text-xs text-ink-faint">
          The worst case is a fact, not an estimate: a prediction share cannot be borrowed, so the
          most a position can lose is exactly what it cost.
        </p>
      </section>
      <section className="mt-10">
        <DisarmEverything />
      </section>
    </main>
  );
}
