import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { padTokenId } from "@/domain/seed";
import { foldRoster } from "@/domain/roster";
import { toLedgers } from "@/domain/dashboard";
import {
  byProfit,
  closesIn,
  gapAbove,
  movement,
  previousSeason,
  seasonFor,
  standings,
  type Cadence,
  type Season,
  type Standing,
} from "@/domain/season";
import { useLedger } from "@/lib/ledger";
import { DEMO_INSTANT_NOTE, useReferenceNow } from "@/lib/now";

export const Route = createFileRoute("/_authenticated/competition")({
  head: () => ({
    meta: [
      { title: "The Competition" },
      {
        name: "description",
        content:
          "Weekly and monthly standings folded from the employment record. Experience earned inside the window decides placing; profit decides nothing.",
      },
      { property: "og:title", content: "The Competition — TEMP Agency" },
      {
        property: "og:description",
        content:
          "Seasons are windows over the ledger. Nothing is stored to run one, so a past season recomputes exactly as it stood.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Competition,
});

function fmtCoverage(c: number | null): string {
  return c === null ? "no assignments" : `${Math.round(c * 100)}%`;
}

function fmtHours(h: number, running: boolean): string {
  return `${h.toFixed(1)}h${running ? " (running)" : ""}`;
}

function fmtPnl(cents: number | null): string {
  if (cents === null) return "no priced result";
  const usd = cents / 100;
  return `${usd >= 0 ? "+" : "-"}$${Math.abs(usd).toFixed(2)}`;
}

function fmtCountdown(ms: number): string {
  const total = Math.floor(ms / 1000);
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m ${s}s`;
}

function MovementCell({ delta, isNew }: { delta: number; isNew: boolean }) {
  if (isNew) return <span className="font-mono text-xs text-ink-muted">new</span>;
  if (delta === 0) return <span className="font-mono text-xs text-ink-muted">— held</span>;
  const up = delta > 0;
  return (
    <span className={`font-mono text-xs ${up ? "text-on" : "text-tie"}`}>
      {up ? "▲" : "▼"} {up ? "up" : "down"} {Math.abs(delta)}
    </span>
  );
}

function StandingsTable({
  season,
  rows,
  moves,
  nameFor,
}: {
  season: Season;
  rows: readonly Standing[];
  moves: Map<number, { delta: number; isNew: boolean }>;
  nameFor: (tempId: number) => string;
}) {
  if (rows.every((r) => r.xp === 0 && r.assignmentsSealed === 0 && r.hoursWorked === 0)) {
    return (
      <p className="panel mt-3 p-4 text-sm">
        No work was recorded in {season.label}. There is nothing to place.
      </p>
    );
  }

  return (
    <div className="mt-3 overflow-x-auto border-2 border-line">
      <table className="w-full min-w-[52rem] border-collapse bg-paper text-left">
        <thead>
          <tr className="border-b-2 border-line">
            {[
              "Place",
              "Movement",
              "TEMP",
              "XP",
              "Sealed",
              "Passed",
              "Coverage",
              "Clean streak",
              "Hours",
            ].map((h) => (
              <th key={h} scope="col" className="stencil px-3 py-2 text-ink-muted">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const gap = gapAbove(rows, i);
            const move = moves.get(row.tempId) ?? { delta: 0, isNew: true };
            return (
              <tr key={row.tempId} className="border-b-2 border-line-soft align-top">
                <td className="px-3 py-2 font-mono text-sm tabular-nums">{i + 1}</td>
                <td className="px-3 py-2">
                  <MovementCell delta={move.delta} isNew={move.isNew} />
                </td>
                <td className="px-3 py-2">
                  <Link
                    to="/temps/$id"
                    params={{ id: String(row.tempId) }}
                    className="font-mono text-sm underline"
                  >
                    {padTokenId(row.tempId)}
                  </Link>
                  <div className="text-xs text-ink-muted">{nameFor(row.tempId)}</div>
                  {gap !== null && gap > 0 && (
                    <div className="mt-1 font-mono text-[11px] text-ink-faint">
                      {gap} XP behind {padTokenId(rows[i - 1]!.tempId)}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 font-mono text-sm tabular-nums">{row.xp}</td>
                <td className="px-3 py-2 font-mono text-sm tabular-nums">
                  {row.assignmentsSealed}
                </td>
                <td className="px-3 py-2 font-mono text-sm tabular-nums">
                  {row.assignmentsPassed}
                </td>
                <td className="px-3 py-2 font-mono text-sm tabular-nums">
                  {fmtCoverage(row.coverage)}
                </td>
                <td className="px-3 py-2 font-mono text-sm tabular-nums">{row.cleanStreak}</td>
                <td className="px-3 py-2 font-mono text-sm tabular-nums">
                  {fmtHours(row.hoursWorked, row.hoursStillRunning)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Competition() {
  const { events } = useLedger();
  // One instant for this page. In Demo it is the fixed seeded instant; in
  // Live it is the wall clock, read after mount. The windows and the
  // countdown both come from it, never from two different clocks.
  const { now, fixed } = useReferenceNow();

  const roster = useMemo(() => foldRoster(events), [events]);
  const nameFor = useMemo(() => {
    const map = new Map(roster.map((r) => [r.tempId, r.name]));
    return (tempId: number) => map.get(tempId) ?? `TEMP ${tempId}`;
  }, [roster]);

  const ledgers = useMemo(
    () =>
      toLedgers(
        roster.map((r) => r.tempId),
        events,
      ),
    [roster, events],
  );

  const boards = useMemo(() => {
    const baseNow = now ?? 0;
    const build = (cadence: Cadence) => {
      const season = seasonFor(cadence, baseNow);
      const prev = previousSeason(cadence, baseNow);
      const rows = standings(ledgers, season, baseNow);
      const prevRows = standings(ledgers, prev, baseNow);
      return { season, prev, rows, prevRows, moves: movement(rows, prevRows) };
    };
    return { weekly: build("weekly"), monthly: build("monthly") };
  }, [ledgers, now]);

  const week = boards.weekly;
  const month = boards.monthly;
  const profitOrder = useMemo(() => byProfit(week.rows), [week.rows]);
  const ordersDiffer = profitOrder.some((row, i) => row.tempId !== week.rows[i]?.tempId);

  // Live has no instant until the wall clock is read after mount. Rather than
  // fold a window from a placeholder, the page says it is waiting.
  if (now === null) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10">
        <h1 className="text-2xl">The Competition</h1>
        <p className="panel mt-4 max-w-xl p-5 text-sm">
          Reading the clock. In Live mode the season window comes from the wall clock, which is only
          available after this page mounts.
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <h1 className="text-2xl">The Competition</h1>
      <p className="mt-2 max-w-3xl text-sm">
        A season is a window over the employment record. Nothing is stored to run one: every figure
        below is folded from the same events the career fold reads, filtered to the window. A season
        can never disagree with an Employment Record, and a finished season recomputes exactly as it
        stood.
      </p>
      <p className="mt-2 max-w-3xl font-mono text-xs text-ink-faint">
        {fixed
          ? `${DEMO_INSTANT_NOTE} The season shown is the one containing that instant, so the countdown is time left in a recorded week, not a live timer.`
          : "Live mode. The windows and the countdown both read the wall clock."}
      </p>
      <p className="mt-2 max-w-3xl text-sm text-ink-muted">
        Placing is decided by experience earned inside the window and nothing else. XP is awarded
        for recording a decision with a price, for explaining a stand-aside, and for sealing an
        assignment inside its mandate. It is never awarded for profit. A refusal from the Risk
        Supervisor is not a breach — it is the supervisor working.
      </p>

      <section className="mt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl">This week — {week.season.label}</h2>
          <span className="font-mono text-xs text-ink-muted">
            {now === null
              ? "closes in —"
              : `${fixed ? "time left in the recorded week" : "closes in"} ${fmtCountdown(closesIn(week.season, now))}`}
          </span>
        </div>
        <StandingsTable
          season={week.season}
          rows={week.rows}
          moves={week.moves}
          nameFor={nameFor}
        />
      </section>

      <section className="mt-10">
        <h2 className="text-xl">This month — {month.season.label}</h2>
        <StandingsTable
          season={month.season}
          rows={month.rows}
          moves={month.moves}
          nameFor={nameFor}
        />
      </section>

      <section className="mt-10">
        <h2 className="text-xl">If money decided it</h2>
        <p className="mt-1 max-w-3xl text-sm text-ink-muted">
          {ordersDiffer
            ? "The two orders below are different. Only the first one decides anything; profit is shown and never scored."
            : "The two orders below happen to agree this week. Only the first one decides anything; profit is shown and never scored."}
        </p>
        <div className="mt-3 grid gap-4 md:grid-cols-2">
          <div className="panel p-4">
            <div className="stencil text-ink-muted">The order that counts — by work</div>
            <ol className="mt-2">
              {week.rows.map((row, i) => (
                <li
                  key={row.tempId}
                  className="flex justify-between border-b-2 border-line-soft py-2 font-mono text-sm"
                >
                  <span>
                    {i + 1}. {padTokenId(row.tempId)}
                  </span>
                  <span className="tabular-nums">{row.xp} xp</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="panel p-4">
            <div className="stencil text-ink-muted">
              The order money would give — decides nothing
            </div>
            <ol className="mt-2">
              {profitOrder.map((row, i) => (
                <li
                  key={row.tempId}
                  className="flex justify-between border-b-2 border-line-soft py-2 font-mono text-sm"
                >
                  <span>
                    {i + 1}. {padTokenId(row.tempId)}
                  </span>
                  <span className="tabular-nums">{fmtPnl(row.pnlCents)}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      <section className="mt-10">
        <h2 className="text-xl">Last week — {week.prev.label}</h2>
        <p className="mt-1 text-sm text-ink-muted">Settled. This board no longer moves.</p>
        <StandingsTable
          season={week.prev}
          rows={week.prevRows}
          moves={new Map(week.prevRows.map((r) => [r.tempId, { delta: 0, isNew: false }]))}
          nameFor={nameFor}
        />
      </section>
    </main>
  );
}
