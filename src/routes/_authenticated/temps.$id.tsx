import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { useMemo } from "react";
import { TempPortrait } from "@/components/TempPortrait";
import { EmploymentRecordTable, stampUtc } from "@/components/EmploymentRecordTable";
import { DESK_TITLE, RANK_TITLE, type Skill } from "@/domain/events";
import { evaluatePromotion, floorProgressCells, foldCareer } from "@/domain/career";
import { foldFinancial, formatCents, formatUsd } from "@/domain/financial";
import { padTokenId } from "@/domain/token";
import { COLLECTION_SIZE } from "@/domain/collection";
import { cn } from "@/lib/utils";
import { SESSION_NOTICE, useLedger } from "@/lib/ledger";
import { ShiftControls } from "@/components/ShiftControls";
import { CopilotProposals } from "@/components/CopilotProposals";
import { TempIntelSection } from "@/components/IntelBoard";
import { useReferenceNow } from "@/lib/now";
import { rankReaches } from "@/domain/desks";
import { CareerLadderPanel } from "@/components/CareerLadderPanel";


export const Route = createFileRoute("/_authenticated/temps/$id")({
  loader: ({ params }) => {
    const tempId = Number(params.id);
    // Any token in the collection has a personnel file: a TEMP hired this
    // session has a record too, it is just a short one.
    if (!Number.isInteger(tempId) || tempId < 1 || tempId > COLLECTION_SIZE) throw notFound();
    return { tempId };
  },
  head: ({ loaderData }) => {
    if (!loaderData) {
      return {
        meta: [{ title: "Unavailable: TEMP Agency" }, { name: "robots", content: "noindex" }],
      };
    }
    const title = `TEMP ${padTokenId(loaderData.tempId)}: personnel file`;
    const description = `Employment record for TEMP ${padTokenId(loaderData.tempId)}: shifts, decisions, stand-asides, sealed assignments and promotion evidence.`;
    return {
      meta: [
        { title },
        { name: "description", content: description },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:type", content: "profile" },
        { name: "twitter:card", content: "summary_large_image" },
      ],
    };
  },
  notFoundComponent: TempNotFound,
  component: TempProfile,
});

function TempNotFound() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <h1 className="text-2xl">No such TEMP</h1>
      <p className="mt-3 text-sm text-ink-muted">
        No token with that id exists in the collection: ids run from 1 to 2222.{" "}
        <Link to="/" className="underline">
          Back to the roster
        </Link>
        .
      </p>
    </main>
  );
}

const SKILLS: readonly Skill[] = ["pricing", "risk", "execution", "research"];

function Mark({ met }: { met: boolean }) {
  return (
    <span aria-hidden="true" className={cn("font-mono text-sm", met ? "text-on" : "text-tie")}>
      {met ? "[x]" : "[ ]"}
    </span>
  );
}

function TempProfile() {
  const { tempId } = Route.useLoaderData();
  const { events: allEvents } = useLedger();
  // One instant per mode, same as every other surface. Before the wall clock
  // is readable in Live, the fixed demo instant is what the record was folded
  // against, so freshness is judged against that and nothing is invented.
  const { now } = useReferenceNow();
  const intelNow = now ?? 0;


  const career = useMemo(() => foldCareer(tempId, allEvents), [tempId, allEvents]);
  const verdict = useMemo(() => evaluatePromotion(career), [career]);
  const book = useMemo(() => foldFinancial(tempId, allEvents), [tempId, allEvents]);
  const events = useMemo(() => allEvents.filter((e) => e.tempId === tempId), [tempId, allEvents]);
  const cells = floorProgressCells(career);
  const maxSkill = Math.max(1, ...SKILLS.map((s) => career.xpBySkill[s]));

  return (
    <main className="mx-auto max-w-6xl px-4 py-6">
      <p className="stencil text-ink-muted">
        <Link to="/" className="underline">
          Roster
        </Link>{" "}
        / personnel file
      </p>

      <header className="panel mt-3 p-4">
        <div className="flex flex-col gap-4 sm:flex-row">
          <div className="w-full max-w-[12rem] shrink-0">
            <TempPortrait tokenId={tempId} />
          </div>
          <div className="min-w-0">
            <div className="stencil text-ink-muted">TEMP {padTokenId(tempId)}</div>
            <h1 className="mt-1 text-2xl">{RANK_TITLE[career.rank]}</h1>
            <dl className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1 font-mono text-sm sm:grid-cols-2">
              <div className="flex gap-2">
                <dt className="text-ink-muted">Desk</dt>
                <dd>{DESK_TITLE[career.currentDesk ?? "research"]}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-ink-muted">Status</dt>
                <dd>
                  {career.onShift && career.currentShiftStartedAt !== null
                    ? `on shift since ${stampUtc(career.currentShiftStartedAt)}`
                    : "off shift"}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-ink-muted">Shifts worked</dt>
                <dd className="tabular-nums">{career.shiftsWorked}</dd>
              </div>
              <div className="flex gap-2">
                <dt className="text-ink-muted">Decisions</dt>
                <dd className="tabular-nums">
                  {career.decisionsRecorded} ({career.standAsides} stand-asides)
                </dd>
              </div>
            </dl>
          </div>
        </div>
        <div className="mt-4 border-t-2 border-line-soft pt-3">
          <ShiftControls career={career} />
          <p className="mt-2 font-mono text-[11px] text-ink-faint">{SESSION_NOTICE}</p>
        </div>
        {career.openAssignments.length > 0 && (
          <div className="mt-3 border-t-2 border-line-soft pt-3 font-mono text-xs">
            <div className="stencil text-ink-muted">Open assignments</div>
            {career.openAssignments.map((a) => (
              <div key={a.assignmentId}>
                {a.title}: {DESK_TITLE[a.desk]} desk, {a.decisionsRequired} decisions required
                {a.mandateDrawdownBps > 0
                  ? `, mandate ${a.mandateDrawdownBps}bp drawdown and ${a.mandateTurnoverTurns} turns`
                  : ", no mandate"}
              </div>
            ))}
          </div>
        )}
      </header>

      {rankReaches(career.rank, "copilot") && (
        <div className="mt-6">
          <CopilotProposals tempId={tempId} events={allEvents} />
        </div>
      )}

      <section className="panel mt-6 p-4">
        <h2 className="text-lg">Progress to The Floor</h2>
        <p className="mt-1 font-mono text-sm">
          {verdict.promotable ? (
            <span className="text-on">
              Promotable now: every requirement for{" "}
              {verdict.nextRank ? RANK_TITLE[verdict.nextRank] : "the next rung"} is met.
            </span>
          ) : verdict.nextRank ? (
            <span className="text-ink-muted">
              Currently {RANK_TITLE[career.rank]}. Next rung: {RANK_TITLE[verdict.nextRank]}.
            </span>
          ) : (
            <span className="text-ink-muted">Floor Trader is the last rung.</span>
          )}
        </p>

        <div className="mt-3 flex gap-[2px] border-2 border-line" aria-hidden="true">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className={cn("h-4 flex-1", i < cells ? "bg-lime" : "bg-sunk")} />
          ))}
        </div>
        <p className="stencil mt-2 text-ink-faint">{cells} of 7 rungs cleared</p>

        <ul className="mt-4 border-2 border-line">
          {verdict.requirements.map((req) => (
            <li
              key={req.label}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b-2 border-line-soft px-3 py-2 last:border-b-0"
            >
              <Mark met={req.met} />
              <span className="sr-only">{req.met ? "met" : "not met"}</span>
              <span className="font-display text-sm font-bold uppercase tracking-tight">
                {req.label}
              </span>
              <span className="font-mono text-xs text-ink-muted">{req.detail}</span>
            </li>
          ))}
        </ul>
      </section>

      <CareerLadderPanel career={career} verdict={verdict} events={events} />

      <section className="mt-6">
        <h2 className="text-lg">Skills</h2>
        <div className="mt-2 border-2 border-line bg-line">
          <div className="grid grid-cols-2 gap-[2px] md:grid-cols-4">
            {SKILLS.map((skill) => (
              <div key={skill} className="bg-paper p-4">
                <div className="stencil text-ink-muted">{skill}</div>
                <div className="mt-2 font-mono text-2xl font-medium tabular-nums">
                  {career.xpBySkill[skill]}
                </div>
                <div className="stencil mt-1 text-ink-faint">
                  xp · {Math.round((career.xpBySkill[skill] / maxSkill) * 100)}% of top skill
                </div>
              </div>
            ))}
          </div>
        </div>
        <p className="mt-2 font-mono text-xs text-ink-muted">
          {career.xp} xp total from {career.unitsOfWork} units of work. XP comes from logged work
          only.
        </p>
      </section>

      <TempIntelSection className="mt-8" tempId={tempId} events={allEvents} nowMs={intelNow} />

      <section className="mt-8">
        <h2 className="text-lg">Employment record</h2>
        <EmploymentRecordTable className="mt-3" events={events} />
      </section>


      <section className="mt-8 border-2 border-line bg-sunk p-4">
        <h2 className="text-lg">Money: kept off the career record</h2>
        <p className="mt-1 text-sm text-ink-muted">
          Nothing in this panel contributes to XP, rank or promotion. It is folded separately from
          the same events.
        </p>

        <div className="mt-3 overflow-x-auto border-2 border-line bg-paper">
          <table className="w-full min-w-[40rem] border-collapse text-left">
            <thead>
              <tr className="border-b-2 border-line">
                <th scope="col" className="stencil px-3 py-2 text-ink-muted">
                  market
                </th>
                <th scope="col" className="stencil px-3 py-2 text-ink-muted">
                  outcome
                </th>
                <th scope="col" className="stencil px-3 py-2 text-right text-ink-muted">
                  shares
                </th>
                <th scope="col" className="stencil px-3 py-2 text-right text-ink-muted">
                  cost
                </th>
                <th scope="col" className="stencil px-3 py-2 text-right text-ink-muted">
                  mark
                </th>
                <th scope="col" className="stencil px-3 py-2 text-right text-ink-muted">
                  unrealised
                </th>
              </tr>
            </thead>
            <tbody>
              {book.positions.map((p) => {
                const unpriced = p.markCents === null;
                return (
                  <tr
                    key={p.positionId}
                    className={cn(
                      "border-b-2 border-line-soft",
                      unpriced && "bg-sunk text-ink-muted",
                    )}
                  >
                    <td className="px-3 py-2 text-sm">{p.market}</td>
                    <td className="px-3 py-2 font-mono text-xs uppercase">{p.outcome}</td>
                    <td className="px-3 py-2 text-right font-mono text-sm tabular-nums">
                      {p.shares}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-sm tabular-nums">
                      {formatCents(p.costCents)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-sm tabular-nums">
                      {formatCents(p.markCents)}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-sm tabular-nums">
                      {unpriced ? "excluded" : formatUsd(p.unrealisedUsd, true)}
                    </td>
                  </tr>
                );
              })}
              {book.positions.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-sm text-ink-muted">
                    No positions on this book.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <dl className="mt-3 grid grid-cols-1 gap-2 font-mono text-sm sm:grid-cols-3">
          <div>
            <dt className="stencil text-ink-muted">cost basis</dt>
            <dd className="tabular-nums">{formatUsd(book.costBasisUsd)}</dd>
          </div>
          <div>
            <dt className="stencil text-ink-muted">unrealised</dt>
            <dd className="tabular-nums">{formatUsd(book.unrealisedUsd, true)}</dd>
          </div>
          <div>
            <dt className="stencil text-ink-muted">realised</dt>
            <dd className="tabular-nums">{formatUsd(book.realisedUsd, true)}</dd>
          </div>
        </dl>

        {!book.valuationComplete && (
          <p className="mt-3 border-2 border-line bg-amber px-3 py-2 font-mono text-xs text-ink">
            Valuation incomplete. {book.unpricedPositions} open position(s) and{" "}
            {book.settledUnpriced} settled position(s) had no usable price and are excluded from the
            totals. They are not counted as zero.
          </p>
        )}
      </section>
    </main>
  );
}
