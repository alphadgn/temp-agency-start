import type { RuleCheck } from "./rule-check-types";

/**
 * Optional signal filters any strategy rule can switch on. Every signal is
 * off by default, so a strategy behaves exactly as before until the holder
 * turns one on. A reading carries its value, the source and the time the
 * source observed it; a missing feed is "unavailable" and never a made-up
 * number. A filter that is on and cannot be read blocks the entry (it fails
 * closed). Blockers (integrity guards) only ever stop an entry: they never
 * place, cancel or size anything.
 */

export type SignalOp = "gte" | "lte";

export interface SignalSpec {
  readonly id: string;
  readonly label: string;
  /** Unit of the value and threshold. */
  readonly unit: string;
  /** "filter": compare to a threshold. "blocker": value 1 = flagged, blocks the entry. */
  readonly kind: "filter" | "blocker";
  readonly defaultOp: SignalOp;
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  /** Where the value comes from. */
  readonly source: string;
  /** What the filter does, in one line. */
  readonly use: string;
  /** Glossary term for the "?" tooltip. */
  readonly term?: string;
}

export const SIGNALS: readonly SignalSpec[] = [
  { id: "analogue_p_tp", label: "Analogue P(take-profit before stop-loss)", unit: "%", kind: "filter", defaultOp: "gte", defaultValue: 55, min: 0, max: 100, step: 1, source: "stored hourly candles (kNN analogues)", use: "Require the share of the 20 most similar past setups that hit the take-profit before the stop-loss to be at least this.", term: "Pattern analogues (kNN)" },
];

export const SIGNAL_IDS = SIGNALS.map((s) => s.id);

export interface SignalReading {
  /** Null = unavailable (feed missing or not enough data). */
  readonly value: number | null;
  /** Epoch ms the source observed it; null when unavailable. */
  readonly at: number | null;
  readonly source: string;
  /** Sample size where the value is a statistic. */
  readonly n?: number;
  readonly note?: string;
}

export type SignalFilters = Readonly<Record<string, { readonly op: SignalOp; readonly value: number }>>;
export type SignalReadings = Readonly<Record<string, SignalReading>>;

export function signalSpec(id: string): SignalSpec | undefined {
  return SIGNALS.find((s) => s.id === id);
}

/** The filters that are on, in registry order. Unknown ids are ignored (the schema rejects them on save). */
export function activeFilters(filters: SignalFilters | null | undefined): { spec: SignalSpec; op: SignalOp; value: number }[] {
  if (!filters) return [];
  return SIGNALS.filter((s) => filters[s.id]).map((s) => ({ spec: s, op: filters[s.id]!.op, value: filters[s.id]!.value }));
}

const fmt = (v: number, unit: string) => `${Math.round(v * 100) / 100}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}`;
const ago = (at: number | null, now: number | undefined) => (at === null || now === undefined ? "" : `, as of ${Math.max(0, Math.round((now - at) / 1000))}s ago`);

/** One rule check per filter that is on. Unavailable fails closed; a blocker fails when flagged. */
export function signalChecks(filters: SignalFilters | null | undefined, readings: SignalReadings | undefined, now?: number): RuleCheck[] {
  const out: RuleCheck[] = [];
  for (const { spec, op, value } of activeFilters(filters)) {
    const r = readings?.[spec.id];
    const field = `signal:${spec.id}`;
    if (!r || r.value === null) {
      out.push({ field, pass: false, text: `${spec.label} unavailable${r?.note ? ` (${r.note})` : ""}: filter on, so no entry ✗` });
      continue;
    }
    const n = r.n !== undefined ? ` (n=${r.n})` : "";
    if (spec.kind === "blocker") {
      const flagged = r.value >= 1;
      out.push({ field, pass: !flagged, text: `${spec.label}: ${flagged ? `flagged${r.note ? `, ${r.note}` : ""}, entry blocked ✗` : "clear ✓"} [${r.source}${ago(r.at, now)}]` });
      continue;
    }
    const ok = op === "gte" ? r.value >= value : r.value <= value;
    out.push({ field, pass: ok, text: `${spec.label} ${fmt(r.value, spec.unit)}${n} ${ok ? (op === "gte" ? "≥" : "≤") : op === "gte" ? "<" : ">"} ${fmt(value, spec.unit)} ${ok ? "✓" : "✗"} [${r.source}${ago(r.at, now)}]` });
  }
  return out;
}
