import { useMemo } from "react";
import { Link } from "@tanstack/react-router";
import type { EmploymentEvent } from "@/domain/events";
import {
  BASIS_TITLE,
  INTEL,
  INTEL_CACHE_NOTICE,
  INTEL_NOTICE,
  boardFromRecord,
  lean,
  notesByAuthor,
  readBoard,
  timeLeftLabel,
  type IntelNote,
} from "@/domain/intel";
import { padTokenId } from "@/domain/token";
import { stampUtc } from "@/components/EmploymentRecordTable";
import { cn } from "@/lib/utils";

function stanceClass(note: IntelNote): string {
  return note.stance === "bullish"
    ? "bg-lime text-ink"
    : note.stance === "bearish"
      ? "bg-tie text-white"
      : "bg-sunk text-ink-muted";
}

function NoteCard({ note, nowMs }: { note: IntelNote; nowMs: number }) {
  const counted = note.confidence >= INTEL.minConfidence;
  return (
    <li className="border-2 border-line p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm">{note.question}</span>
        <span className={cn("stencil border-2 border-line px-2 py-1", stanceClass(note))}>
          {note.stance}
        </span>
      </div>
      <p className="mt-2 text-sm text-ink-muted">{note.note}</p>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 font-mono text-[11px]">
        <dt className="text-ink-muted">confidence</dt>
        <dd className="text-right tabular-nums">
          {note.confidence.toFixed(2)}
          {counted ? "" : " — under the bar, excluded from the lean"}
        </dd>
        <dt className="text-ink-muted">basis</dt>
        <dd className="text-right">{BASIS_TITLE[note.basis]}</dd>
        <dt className="text-ink-muted">author</dt>
        <dd className="text-right">
          <Link
            to="/temps/$id"
            params={{ id: String(note.tempId) }}
            className="underline underline-offset-2"
          >
            {padTokenId(note.tempId)}
          </Link>
        </dd>
        <dt className="text-ink-muted">filed</dt>
        <dd className="text-right tabular-nums">{stampUtc(note.at)}</dd>
        <dt className="text-ink-muted">expires</dt>
        <dd className="text-right tabular-nums">{timeLeftLabel(note, nowMs)}</dd>
      </dl>
      <p className="mt-2 font-mono text-[11px] text-ink-faint">
        {note.citedAt === null || note.citedBy === null
          ? "Not used yet. Filing pays nothing; the author earns only when a trader uses it."
          : `Used by ${padTokenId(note.citedBy)} at ${stampUtc(note.citedAt)} — +${INTEL.citationXp} xp to the author, paid once.`}
      </p>
    </li>
  );
}

/** The desk board: every unexpired note one holder's TEMPs can read. */
export function IntelBoardPanel({
  events,
  nowMs,
  className,
}: {
  events: readonly EmploymentEvent[];
  nowMs: number;
  className?: string;
}) {
  const notes = useMemo(() => readBoard(boardFromRecord(events, nowMs), nowMs), [events, nowMs]);

  const bySubject = useMemo(() => {
    const map = new Map<string, IntelNote[]>();
    for (const n of notes) {
      const list = map.get(n.subject) ?? [];
      list.push(n);
      map.set(n.subject, list);
    }
    return [...map.entries()];
  }, [notes]);

  return (
    <section className={cn("panel p-4", className)}>
      <h2 className="text-xl">The board</h2>
      <p className="mt-2 max-w-3xl text-sm text-ink-muted">{INTEL_NOTICE}</p>
      <p className="mt-2 max-w-3xl font-mono text-xs text-ink-faint">{INTEL_CACHE_NOTICE}</p>

      {notes.length === 0 ? (
        <p className="mt-4 font-mono text-xs text-ink-muted">
          Nothing fresh on the board. Notes expire {INTEL.ttlMinutes} minutes after they are filed,
          and the traders behave exactly as they would with no board at all.
        </p>
      ) : (
        <div className="mt-4 space-y-6">
          {bySubject.map(([subject, list]) => {
            const l = lean(list);
            return (
              <div key={subject}>
                <div className="flex flex-wrap items-baseline justify-between gap-2 border-b-2 border-line pb-1">
                  <span className="font-mono text-xs">{subject}</span>
                  <span className="font-mono text-xs tabular-nums text-ink-muted">
                    desk lean {l.value >= 0 ? "+" : ""}
                    {l.value.toFixed(2)} from {l.counted} note{l.counted === 1 ? "" : "s"} at or over{" "}
                    {INTEL.minConfidence.toFixed(2)}
                  </span>
                </div>
                <ul className="mt-2 space-y-2">
                  {list.map((n) => (
                    <NoteCard key={n.id} note={n} nowMs={nowMs} />
                  ))}
                </ul>
                <p className="mt-2 font-mono text-[11px] text-ink-faint">
                  {Math.abs(l.value) >= INTEL.actWeight
                    ? `At or past ${INTEL.actWeight.toFixed(2)} the desk acts on this: it widens an entry the price action already justified by ${(INTEL.widen * 100).toFixed(0)}% of the floor, or vetoes one pointing the other way. It cannot lift anything over the floor.`
                    : `Under the ${INTEL.actWeight.toFixed(2)} weight needed to act on it either way.`}
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** What one TEMP has filed, and what has been used. */
export function TempIntelSection({
  tempId,
  events,
  nowMs,
  className,
}: {
  tempId: number;
  events: readonly EmploymentEvent[];
  nowMs: number;
  className?: string;
}) {
  const notes = useMemo(() => notesByAuthor(events, tempId), [events, tempId]);
  const cited = notes.filter((n) => n.citedAt !== null);

  return (
    <section className={className}>
      <h2 className="text-lg">Intel</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink-muted">
        Filed notes carry no XP. This TEMP earns {INTEL.citationXp} xp the first time a trader uses
        one — filing is not the achievement, being useful to a trader is.
      </p>
      <p className="mt-1 font-mono text-xs text-ink-faint">
        {notes.length} filed, {cited.length} used. An expired note leaves the board and stays on the
        Employment Record.
      </p>

      {notes.length === 0 ? (
        <p className="mt-3 font-mono text-xs text-ink-muted">
          Nothing filed to the board yet.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {notes.map((n) => (
            <li key={n.id} className="border-2 border-line bg-paper p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm">{n.question}</span>
                <span className={cn("stencil border-2 border-line px-2 py-1", stanceClass(n))}>
                  {n.stance} {n.confidence.toFixed(2)}
                </span>
              </div>
              <p className="mt-2 text-sm text-ink-muted">{n.note}</p>
              <p className="mt-2 font-mono text-[11px] text-ink-faint">
                {stampUtc(n.at)} · {BASIS_TITLE[n.basis]} ·{" "}
                {n.expiresAt > nowMs ? timeLeftLabel(n, nowMs) : "expired, off the board"} ·{" "}
                {n.citedAt === null || n.citedBy === null
                  ? "not used"
                  : `used by ${padTokenId(n.citedBy)}, +${INTEL.citationXp} xp`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
