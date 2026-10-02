import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { WorkLogTerminal } from "@/components/WorkLogTerminal";
import { TempPortrait } from "@/components/TempPortrait";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { evaluatePromotion, foldCareer, type CareerRecord } from "@/domain/career";
import { DESK_RANK_FLOOR, rankReaches, rungGap } from "@/domain/desks";
import { padTokenId } from "@/domain/token";
import { EMPTY_BOARD, useDeskBoard } from "@/lib/board";
import { calibrateEdgeFloor, formatModelCents, formatPoints, formatTimeRemaining } from "@/domain/pricing";
import { closedPositions } from "@/domain/desk";
import { effectiveEdgeFloor, matchRule, type MarketFacts } from "@/domain/strategy";
import { armedStrategy, useStrategies } from "@/lib/strategies";
import type { PriceableMarket } from "@/domain/board";
import { foldRoster } from "@/domain/roster";
import { useLedger } from "@/lib/ledger";
import { cn } from "@/lib/utils";
import { DeskRunPanel } from "@/components/DeskRunPanel";
import { SpotBoardPanel } from "@/components/SpotBoardPanel";
import { SectionTabs } from "@/components/SectionTabs";

export const Route = createFileRoute("/_authenticated/floor")({
  head: () => ({
    meta: [
      { title: "The Floor: TEMPs working to a standing mandate" },
      {
        name: "description",
        content:
          "The L4 desk: every TEMP working to a standing mandate, its drawdown and turnover ceilings, and how much of each it has used.",
      },
      { property: "og:title", content: "The Floor: TEMP Agency" },
      {
        property: "og:description",
        content:
          "Mandate usage folded from the employment record. Drawdown and turnover against ceiling. No profit figure appears here.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: TheFloor,
});

function Meter({ label, used, note }: { label: string; used: number | null; note: string }) {
  const pct = used === null ? 0 : Math.min(1, used);
  const over = used !== null && used > 1;
  return (
    <div>
      <div className="flex items-baseline justify-between font-mono text-xs">
        <span className="stencil text-ink-muted">{label}</span>
        <span className="tabular-nums">
          {used === null ? "no mandate exercised yet" : `${(used * 100).toFixed(0)}% of ceiling`}
        </span>
      </div>
      <div className="mt-1 h-3 border-2 border-line bg-sunk">
        <div
          className={cn("h-full", over ? "bg-tie" : "bg-lime")}
          style={{ width: `${pct * 100}%` }}
        />
      </div>
      <div className="mt-1 font-mono text-[11px] text-ink-faint">{note}</div>
    </div>
  );
}

function FloorCard({ career, name }: { career: CareerRecord; name: string }) {
  return (
    <article className="panel p-4">
      <div className="flex items-start gap-3">
        <div className="w-20 shrink-0">
          <TempPortrait tokenId={career.tempId} />
        </div>
        <div className="min-w-0">
          <h2 className="text-base">
            <Link to="/temps/$id" params={{ id: String(career.tempId) }} className="underline">
              {padTokenId(career.tempId)}
            </Link>{" "}
            {RANK_TITLE[career.rank]}
          </h2>
          <div className="font-mono text-xs text-ink-muted">{name}</div>
          <div className="mt-1 font-mono text-xs">
            {career.onShift ? (
              <span className="text-on">
                on shift at {DESK_TITLE[career.currentDesk ?? "floor"]}
              </span>
            ) : (
              <span className="text-ink-muted">off shift</span>
            )}
            {" · "}
            {career.sealedAssignments.length} sealed
          </div>
        </div>
      </div>

      <div className="mt-4 space-y-3">
        <Meter
          label="Drawdown vs ceiling"
          used={career.drawdownVsMandate}
          note="worst peak drawdown recorded against the mandate ceiling"
        />
        <Meter
          label="Turnover vs ceiling"
          used={career.turnoverVsMandate}
          note="book turns used against the mandate ceiling"
        />
      </div>

      {career.openAssignments.length > 0 && (
        <div className="mt-3 border-t-2 border-line-soft pt-3 font-mono text-xs">
          <div className="stencil text-ink-muted">Standing mandate</div>
          {career.openAssignments.map((a) => (
            <div key={a.assignmentId}>
              {a.title}: {a.mandateDrawdownBps}bp drawdown, {a.mandateTurnoverTurns} turns,{" "}
              {a.decisionsRequired} decisions required
            </div>
          ))}
        </div>
      )}
    </article>
  );
}

function factsFor(m: PriceableMarket): MarketFacts {
  const q = m.question;
  return {
    symbol: q.symbol,
    direction:
      q.kind === "terminal"
        ? q.direction
        : q.kind === "barrier"
          ? q.towards === "up"
            ? "above"
            : "below"
          : null,
    daysToExpiry: m.assessment.tYears * 365,
    liquidityUsd: m.liquidityUsd,
    volume24hUsd: m.volume24hUsd,
    spreadCents: m.book.spreadCents,
    depthUsd: m.book.depthUsd,
  };
}

function ShapeTag({ kind }: { kind: "terminal" | "barrier" | "corridor" }) {
  return (
    <span className="stencil ml-2 border-2 border-line bg-sunk px-1 py-[1px] text-[10px]">
      {kind}
    </span>
  );
}

function TheFloor() {
  const { events } = useLedger();
  const board = useDeskBoard();
  const strategies = useStrategies();

  const roster = useMemo(
    () => foldRoster(events).map((t) => ({ temp: t, career: foldCareer(t.tempId, events) })),
    [events],
  );

  const armed = armedStrategy(strategies.data);

  const calibrated = useMemo(
    () => calibrateEdgeFloor(roster.flatMap((r) => closedPositions(r.temp.tempId, events))),
    [roster, events],
  );

  const filtered = useMemo(() => {
    const all = board.data?.priceable ?? [];
    if (!armed) {
      return {
        rows: all.map((m) => ({ market: m, ruleIndex: null as number | null })),
        excluded: [] as { market: PriceableMarket; reason: string }[],
      };
    }
    const rows: { market: PriceableMarket; ruleIndex: number | null }[] = [];
    const excluded: { market: PriceableMarket; reason: string }[] = [];
    for (const m of all) {
      const match = matchRule(armed.rules, factsFor(m));
      if ("rule" in match) rows.push({ market: m, ruleIndex: match.index });
      else excluded.push({ market: m, reason: match.reason });
    }
    return { rows, excluded };
  }, [board.data, armed]);

  const onFloor = roster.filter((r) => rankReaches(r.career.rank, "floor"));
  const short = roster.filter((r) => !rankReaches(r.career.rank, "floor"));
  const floorEvents = useMemo(
    () => events.filter((e) => e.type !== "financial_result" && "desk" in e && e.desk === "floor"),
    [events],
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <SectionTabs section="agency" />
      <h1 className="text-2xl">The Floor</h1>
      <p className="mt-2 max-w-2xl text-sm text-ink-muted">
        The L4 desk. A TEMP here works to a standing mandate you set, inside a drawdown ceiling and
        a turnover ceiling. Usage below is career data folded from the record. No profit figure
        appears on this page.
      </p>

      <DeskRunPanel />

      <section className="mt-6">
        <h2 className="text-xl">Working to a mandate</h2>
        {onFloor.length === 0 ? (
          <p className="mt-2 text-sm">No TEMP on your roster has reached The Floor yet.</p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {onFloor.map((r) => (
              <FloorCard key={r.temp.tempId} career={r.career} name={r.temp.name} />
            ))}
          </div>
        )}
      </section>

      {short.length > 0 && (
        <section className="mt-8">
          <h2 className="text-xl">Not yet on The Floor</h2>
          <p className="mt-1 text-sm text-ink-muted">
            These TEMPs are absent from the desk because their rank has not reached it. The floor is{" "}
            {RANK_TITLE[DESK_RANK_FLOOR.floor]}.
          </p>
          <div className="mt-3 border-2 border-line bg-line">
            <div className="grid grid-cols-1 gap-[2px] md:grid-cols-2">
              {short.map(({ temp, career }) => {
                const verdict = evaluatePromotion(career);
                const gap = rungGap(career.rank, "floor");
                return (
                  <div key={temp.tempId} className="bg-paper p-4">
                    <div className="flex items-baseline justify-between">
                      <Link
                        to="/temps/$id"
                        params={{ id: String(temp.tempId) }}
                        className="font-display text-base font-bold uppercase tracking-tight underline"
                      >
                        {padTokenId(temp.tempId)} {RANK_TITLE[career.rank]}
                      </Link>
                      <span className="font-mono text-xs text-ink-muted">
                        {gap} rung{gap === 1 ? "" : "s"} short
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-xs text-ink-muted">
                      next rung:{" "}
                      {verdict.nextRank ? RANK_TITLE[verdict.nextRank] : "at the top of the ladder"}
                    </div>
                    <ul className="mt-2 font-mono text-xs">
                      {verdict.requirements.map((req) => (
                        <li key={req.label} className={req.met ? "text-on" : "text-ink-muted"}>
                          <span aria-hidden="true">{req.met ? "[x]" : "[ ]"}</span>{" "}
                          <span className="sr-only">{req.met ? "met:" : "not met:"}</span>
                          {req.label}: {req.detail}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              {short.length % 2 === 1 && (
                <div className="hidden bg-paper md:block" aria-hidden="true" />
              )}
            </div>
          </div>
        </section>
      )}

      <section className="mt-8">
        <h2 className="text-xl">The board right now</h2>
        <p className="mt-1 max-w-2xl text-sm text-ink-muted">
          Live Polymarket markets, priced from Coinbase spot and realised volatility at the instant
          they were read. Edge is measured against the midpoint, but a trade is only actionable on
          the edge that survives crossing to the ask, so both are shown. A market the model cannot
          price, or whose book is not a market, is refused underneath with the reason and can never
          produce an order.
        </p>
        {board.isLoading && (
          <p className="mt-2 font-mono text-xs text-ink-muted">Reading the venue.</p>
        )}
        {board.error && (
          <p className="mt-2 font-mono text-xs text-tie">
            The venue read failed: {board.error instanceof Error ? board.error.message : "unknown"}
          </p>
        )}
        {armed ? (
          <p className="mt-2 font-mono text-xs">
            Filtered through the armed strategy <span className="underline">{armed.name}</span> -{" "}
            {armed.rules.length} rule(s), read in file order.
          </p>
        ) : (
          <p className="mt-2 font-mono text-xs text-ink-muted">
            No strategy is armed, so the whole priceable board is shown and no rule governs any
            market.
          </p>
        )}
        <p className="mt-1 font-mono text-xs text-ink-muted">
          Calibrated floor {formatPoints(calibrated.points)}: {calibrated.rationale}
        </p>
        {board.data && board.data.priceable.length === 0 && (
          <p className="mt-2 font-mono text-xs text-ink-muted">{EMPTY_BOARD}</p>
        )}
        {board.data && board.data.priceable.length > 0 && filtered.rows.length === 0 && (
          <p className="mt-2 font-mono text-xs text-ink-muted">
            Every priceable market was excluded by the armed strategy. That is a strategy decision,
            not a pricing failure.
          </p>
        )}
        {filtered.rows.length > 0 && (
          <div className="mt-3 overflow-x-auto border-2 border-line">
            <table className="w-full min-w-[62rem] border-collapse font-mono text-xs">
              <thead className="border-b-2 border-line bg-sunk text-left">
                <tr>
                  <th scope="col" className="p-2 font-normal">
                    Question
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Expires
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Vol window
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Model
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Bid
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Mid
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Ask
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Spread
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Edge vs mid
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    After crossing
                  </th>
                  <th scope="col" className="p-2 text-right font-normal">
                    Floor
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.rows.map(({ market: m, ruleIndex }) => {
                  const rule = ruleIndex === null ? null : armed?.rules[ruleIndex] ?? null;
                  const floor = effectiveEdgeFloor(
                    rule ? rule.edge_floor_points : calibrated.points,
                    calibrated.points,
                  );
                  return (
                  <tr key={m.marketId} className="border-b-2 border-line-soft last:border-b-0">
                    <td className="p-2">
                      {m.question.text}
                      <ShapeTag kind={m.question.kind} />
                      {rule && (
                        <span className="ml-2 text-[11px] text-ink-faint">
                          rule {ruleIndex! + 1}
                          {rule.notes ? `: ${rule.notes}` : ""}
                        </span>
                      )}
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {formatTimeRemaining(m.assessment.tYears)}
                    </td>
                    <td className="p-2 text-right tabular-nums text-ink-muted">
                      {m.horizon.lookbackDays.toFixed(0)}d
                      <span className="block text-[10px] text-ink-faint">
                        {m.horizon.granularity === 3600
                          ? "1h bars"
                          : m.horizon.granularity === 21600
                            ? "6h bars"
                            : "1d bars"}
                      </span>
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {formatModelCents(m.assessment.modelYesCents)}
                    </td>
                    <td className="p-2 text-right tabular-nums">{m.book.bidCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums">{m.book.midCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums">{m.book.askCents.toFixed(1)}c</td>
                    <td className="p-2 text-right tabular-nums">
                      {m.book.spreadCents.toFixed(1)}c
                    </td>
                    <td className="p-2 text-right tabular-nums text-ink-muted">
                      {m.assessment.edgePoints === null
                        ? "unpriced"
                        : `${formatPoints(m.assessment.edgePoints)} on ${m.assessment.outcome.toUpperCase()}`}
                    </td>
                    <td
                      className={cn(
                        "p-2 text-right tabular-nums",
                        m.crossEdgePoints >= floor.points ? "text-on" : "",
                      )}
                    >
                      {formatPoints(m.crossEdgePoints)}
                      <span className="block text-[10px] text-ink-faint">
                        buy at {m.costCents.toFixed(1)}c
                      </span>
                    </td>
                    <td className="p-2 text-right tabular-nums">
                      {formatPoints(floor.points)}
                      <span className="block text-[10px] text-ink-faint">
                        strategy {formatPoints(floor.strategyPoints)} · calibrated{" "}
                        {formatPoints(floor.calibratedPoints)} · {floor.bound} binds
                      </span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {filtered.excluded.length > 0 && (
          <details className="mt-3 border-2 border-line p-3">
            <summary className="stencil cursor-pointer text-ink-muted">
              {filtered.excluded.length} market(s) excluded by the strategy, not by the model
            </summary>
            <ul className="mt-2 space-y-1 font-mono text-[11px] text-ink-muted">
              {filtered.excluded.map((x) => (
                <li key={x.market.marketId}>
                  {x.market.question.text}: {x.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
        {board.data && board.data.unpriceable.length > 0 && (
          <details className="mt-3 border-2 border-line p-3">
            <summary className="stencil cursor-pointer text-ink-muted">
              {board.data.unpriceable.length} market(s) refused: not tradable
            </summary>
            <ul className="mt-2 border-2 border-line-soft p-2 font-mono text-[11px]">
              {board.data.refusalCounts.map((r) => (
                <li key={r.code}>
                  <span className="tabular-nums">{r.count}</span>: {r.label}
                </li>
              ))}
            </ul>
            <ul className="mt-2 space-y-1 font-mono text-[11px] text-ink-muted">
              {board.data.unpriceable.slice(0, 40).map((m) => (
                <li key={m.marketId}>
                  {m.question}: {m.reason}
                </li>
              ))}
            </ul>
          </details>
        )}
        {board.data && board.data.feedFailures.length > 0 && (
          <ul className="mt-2 font-mono text-[11px] text-tie">
            {board.data.feedFailures.map((f) => (
              <li key={f.symbol}>
                {f.symbol}: {f.reason}
              </li>
            ))}
          </ul>
        )}
      </section>

      <SpotBoardPanel />

      <section className="mt-8">
        <h2 className="text-xl">Work log, The Floor only</h2>
        <WorkLogTerminal className="mt-3" events={floorEvents} />
      </section>
    </main>
  );
}
