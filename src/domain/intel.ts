/**
 * The desk intel board.
 *
 * The desk is the holder. Every TEMP one holder owns shares one board, and
 * there is nothing to wire and nothing to configure: a TEMP on a research
 * posting files notes, a TEMP on a trading posting reads them. Two TEMPs in
 * two roles and one TEMP doing both are the same code path.
 *
 * Three rules are the feature, not guardrails on it:
 *
 * 1. Optional. An empty board leaves the trader behaving exactly as it did
 *    before this file existed. A single TEMP is a complete agent.
 * 2. Intel never creates a trade. It widens an entry window the price action
 *    already justified, or it vetoes one. No quantity of agreeing notes moves
 *    anything above the edge floor — the same refusal the floor already makes.
 * 3. Notes go stale. A view on a market is a statement about a moment; an
 *    expired note is dropped rather than quietly reused.
 *
 * The board is a cache, not a record. Every note is written to its author's
 * Employment Record first as an `intel_published` event; this is the readable
 * index over the unexpired ones. Losing the board costs the desk its fresh
 * notes and costs nobody their career.
 *
 * Pure. No clock read inside; callers pass nowMs.
 */

import type { EmploymentEvent } from "./events";

export const INTEL = {
  ttlMinutes: 90,
  minConfidence: 0.5,
  /** Agreeing intel moves the entry threshold by this much, in range fraction. */
  widen: 0.1,
  /** Desk lean at or past this agrees, or vetoes when it points the other way. */
  actWeight: 0.5,
  capacity: 200,
  /** XP the author earns the first time a trader uses its note. */
  citationXp: 12,
} as const;

export type IntelStance = "bullish" | "bearish" | "neutral";
export type IntelBasis = "settlement_source" | "realised_vol" | "venue_depth" | "time_decay";

export const STANCE_TITLE: Record<IntelStance, string> = {
  bullish: "bullish",
  bearish: "bearish",
  neutral: "neutral",
};

export const BASIS_TITLE: Record<IntelBasis, string> = {
  settlement_source: "settlement source",
  realised_vol: "realised vol",
  venue_depth: "venue depth",
  time_decay: "time decay",
};

export interface IntelNote {
  readonly id: string;
  readonly at: number;
  readonly expiresAt: number;
  readonly tempId: number;
  readonly assignmentId: string;
  /** What the note is about: the market's condition id. */
  readonly subject: string;
  /** The question as a holder reads it, carried so the UI needs no lookup. */
  readonly question: string;
  readonly stance: IntelStance;
  readonly confidence: number;
  readonly basis: IntelBasis;
  readonly note: string;
  /** Set once. The author is paid once. */
  readonly citedAt: number | null;
  readonly citedBy: number | null;
}

/** The board itself: an ordered set of notes and nothing more. */
export type IntelBoard = readonly IntelNote[];

export const EMPTY_BOARD: IntelBoard = [];

const MINUTE = 60_000;

export function expiryFor(atMs: number): number {
  return atMs + INTEL.ttlMinutes * MINUTE;
}

/**
 * Deterministic id. The same read never files the same note twice: the id is
 * a function of who filed it, under which assignment, about what, and when.
 */
export function noteId(
  tempId: number,
  assignmentId: string,
  subject: string,
  atMs: number,
): string {
  const input = `${tempId}|${assignmentId}|${subject}|${atMs}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 + c + i, 2246822519) >>> 0;
  }
  return `IN-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

export function isFresh(note: IntelNote, nowMs: number): boolean {
  return note.expiresAt > nowMs;
}

export function freshNotes(notes: IntelBoard, nowMs: number): readonly IntelNote[] {
  return notes.filter((n) => isFresh(n, nowMs));
}

/** Everything the desk can still read, newest first. */
export function readBoard(board: IntelBoard, nowMs: number): readonly IntelNote[] {
  return [...freshNotes(board, nowMs)].sort((a, b) => b.at - a.at || a.id.localeCompare(b.id));
}

export function intelFor(
  board: IntelBoard,
  subjects: readonly string[],
  nowMs: number,
): readonly IntelNote[] {
  const wanted = new Set(subjects);
  return readBoard(board, nowMs).filter((n) => wanted.has(n.subject));
}

/**
 * Publish. Expired notes are dropped on the way through, and the board caps
 * at INTEL.capacity with the oldest falling off first. Nothing is removed
 * from any Employment Record by this: the board forgets, the record does not.
 */
export function publishNotes(
  board: IntelBoard,
  notes: readonly IntelNote[],
  nowMs: number,
): IntelBoard {
  const kept = new Map<string, IntelNote>();
  for (const n of freshNotes(board, nowMs)) kept.set(n.id, n);
  for (const n of notes) {
    if (!isFresh(n, nowMs)) continue;
    if (kept.has(n.id)) continue;
    kept.set(n.id, n);
  }
  const ordered = [...kept.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  return ordered.slice(Math.max(0, ordered.length - INTEL.capacity));
}

export interface CitationResult {
  readonly board: IntelBoard;
  /** Only these ids earn their author anything. */
  readonly cited: readonly string[];
}

/**
 * The board is the arbiter of first use, not the author's ledger: two traders
 * reading the same note in the same second get the same answer, because only
 * the first call finds citedAt null.
 */
export function markCited(
  board: IntelBoard,
  ids: readonly string[],
  byTempId: number,
  nowMs: number,
): CitationResult {
  const wanted = new Set(ids);
  const cited: string[] = [];
  const next = board.map((note) => {
    if (!wanted.has(note.id) || note.citedAt !== null) return note;
    cited.push(note.id);
    return { ...note, citedAt: nowMs, citedBy: byTempId };
  });
  return { board: next, cited };
}

export interface Lean {
  /** -1 fully bearish to +1 fully bullish, confidence-weighted. */
  readonly value: number;
  /** Notes that counted at all. */
  readonly counted: number;
  /** The half that carried the result. Only this half earns a citation. */
  readonly agreeing: readonly IntelNote[];
}

function sign(stance: IntelStance): number {
  return stance === "bullish" ? 1 : stance === "bearish" ? -1 : 0;
}

/**
 * Notes under minConfidence are excluded entirely rather than counted small,
 * so a pile of weak views cannot add up to a strong one.
 */
export function lean(notes: readonly IntelNote[]): Lean {
  const counted = notes.filter((n) => n.confidence >= INTEL.minConfidence);
  if (counted.length === 0) return { value: 0, counted: 0, agreeing: [] };
  const weight = counted.reduce((s, n) => s + n.confidence, 0);
  const value = weight === 0 ? 0 : counted.reduce((s, n) => s + sign(n.stance) * n.confidence, 0) / weight;
  const direction = value > 0 ? 1 : value < 0 ? -1 : 0;
  // A note that argued the losing side was read and overruled. Crediting it
  // would pay a researcher for being outvoted.
  const agreeing = direction === 0 ? [] : counted.filter((n) => sign(n.stance) === direction);
  return { value, counted: counted.length, agreeing };
}

export type IntelEffectKind = "no_intel" | "not_actionable" | "widened" | "vetoed" | "no_change";

export interface IntelEffect {
  readonly kind: IntelEffectKind;
  /** The floor the order is judged against after intel. Never lowered below
   *  a floor the price action had not already cleared. */
  readonly floorPoints: number;
  readonly actionable: boolean;
  readonly lean: Lean;
  /** The notes that would be cited if this order is placed. */
  readonly cite: readonly string[];
  readonly explanation: string;
}

/**
 * Rule 2, written down. Intel cannot make a signal out of nothing: when the
 * price action has not cleared the floor on its own, the answer is the same
 * as it was before the board existed, whatever the notes say.
 */
export function applyIntel(input: {
  readonly baseFloorPoints: number;
  readonly edgePoints: number;
  /** The side the price action points to. */
  readonly direction: "yes" | "no";
  readonly notes: readonly IntelNote[];
}): IntelEffect {
  const l = lean(input.notes);
  const base = input.baseFloorPoints;
  const clearsOnPrice = input.edgePoints >= base;

  if (l.counted === 0) {
    return {
      kind: "no_intel",
      floorPoints: base,
      actionable: clearsOnPrice,
      lean: l,
      cite: [],
      explanation:
        "No fresh note on the board for this market. The trader behaves exactly as it would with no board at all.",
    };
  }

  const towardYes = l.value > 0;
  const agreesWithOrder = input.direction === "yes" ? towardYes : !towardYes;
  const strong = Math.abs(l.value) >= INTEL.actWeight;

  if (strong && !agreesWithOrder) {
    return {
      kind: "vetoed",
      floorPoints: base,
      actionable: false,
      lean: l,
      cite: [],
      explanation: `The desk leans ${l.value > 0 ? "bullish" : "bearish"} at ${Math.abs(l.value).toFixed(2)} against this side. Intel can veto an entry; it is not overridden by wanting the trade.`,
    };
  }

  if (!clearsOnPrice) {
    return {
      kind: "not_actionable",
      floorPoints: base,
      actionable: false,
      lean: l,
      cite: [],
      explanation:
        "The price action never cleared the floor, so there is nothing for intel to widen. No quantity of agreeing notes moves anything above the floor.",
    };
  }

  if (strong && agreesWithOrder) {
    return {
      kind: "widened",
      floorPoints: base * (1 - INTEL.widen),
      actionable: true,
      lean: l,
      cite: l.agreeing.map((n) => n.id),
      explanation: `The desk agrees at ${Math.abs(l.value).toFixed(2)}, so the entry window widens by ${(INTEL.widen * 100).toFixed(0)}% of the floor. The signal was already there; intel only made the window wider.`,
    };
  }

  return {
    kind: "no_change",
    floorPoints: base,
    actionable: clearsOnPrice,
    lean: l,
    cite: [],
    explanation: `The desk lean is ${Math.abs(l.value).toFixed(2)}, under the ${INTEL.actWeight.toFixed(2)} weight needed to act on it either way.`,
  };
}

/* ------------------------------------------------------- board from record */

/**
 * Rebuild the board from the record. The record is the source: an
 * `intel_published` event is the note, an `intel_cited` event is its one
 * citation. Expired notes are not on the board — their events stay on the
 * Employment Record forever, because nothing is ever removed from it.
 */
export function boardFromRecord(events: readonly EmploymentEvent[], nowMs: number): IntelBoard {
  const notes: IntelNote[] = [];
  const citations = new Map<string, { at: number; by: number }>();

  for (const event of [...events].sort((a, b) => a.at - b.at)) {
    if (event.type === "intel_published") {
      notes.push({
        id: event.noteId,
        at: event.at,
        expiresAt: expiryFor(event.at),
        tempId: event.tempId,
        assignmentId: event.assignmentId,
        subject: event.subject,
        question: event.question,
        stance: event.stance,
        confidence: event.confidence,
        basis: event.basis,
        note: event.note,
        citedAt: null,
        citedBy: null,
      });
      continue;
    }
    if (event.type === "intel_cited" && !citations.has(event.noteId)) {
      citations.set(event.noteId, { at: event.at, by: event.citedBy });
    }
  }

  const withCitations = notes.map((n) => {
    const c = citations.get(n.id);
    return c ? { ...n, citedAt: c.at, citedBy: c.by } : n;
  });

  return publishNotes(EMPTY_BOARD, withCitations, nowMs);
}

/** Every note this TEMP filed, fresh or expired. Read from the record. */
export function notesByAuthor(
  events: readonly EmploymentEvent[],
  tempId: number,
): readonly IntelNote[] {
  const all = boardFromRecord(events, -Infinity);
  return all.filter((n) => n.tempId === tempId).sort((a, b) => b.at - a.at);
}

export function timeLeftLabel(note: IntelNote, nowMs: number): string {
  const left = note.expiresAt - nowMs;
  if (left <= 0) return "expired";
  const mins = Math.floor(left / MINUTE);
  if (mins < 60) return `${mins}m left`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m left`;
}

export const INTEL_NOTICE =
  "The board is optional. With nothing on it the trader behaves exactly as it did before this file existed. Intel widens an entry the price action already justified, or vetoes one — it can never make a signal out of nothing, and no quantity of agreeing notes moves anything above the edge floor.";

export const INTEL_CACHE_NOTICE =
  "The board is a cache, not a record. Every note was written to its author's Employment Record first; this is the readable index over the unexpired ones. An expired note leaves the board and stays on the record.";
