/**
 * Think Tank confluence filters. Every opt-in signal defaults on for a new
 * strategy and for every review. A reading adds weight only. It never blocks
 * a trade, and a pair with no feed is n/a instead of a failed check.
 * Armed strategies keep their saved set until the holder confirms.
 */
import { SIGNALS, type SignalReading, type SignalSpec } from "@/domain/signals";

export type FilterState = "pass" | "fail" | "na";

export interface FilterScore {
  readonly id: string;
  readonly label: string;
  readonly state: FilterState;
  readonly detail: string;
  /** +1 agrees, −1 weighs against, null is excluded. */
  readonly weight: 1 | -1 | null;
}

export type AnalysisFilterSet = Readonly<Record<string, boolean>>;

export function defaultAnalysisFilters(): AnalysisFilterSet {
  return Object.fromEntries(SIGNALS.map((spec) => [spec.id, true]));
}

/** New rows start with every filter on. A set already stored is kept. */
export function withDefaultAnalysisFilters<T extends Record<string, unknown>>(params: T): T & { analysis_filters: AnalysisFilterSet } {
  const current = params["analysis_filters"];
  if (current && typeof current === "object" && !Array.isArray(current)) {
    return params as T & { analysis_filters: AnalysisFilterSet };
  }
  return { ...params, analysis_filters: defaultAnalysisFilters() };
}

export function readAnalysisFilters(params: unknown): AnalysisFilterSet | null {
  const raw = (params as { analysis_filters?: unknown } | null)?.analysis_filters;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const out: Record<string, boolean> = {};
  for (const spec of SIGNALS) {
    const value = (raw as Record<string, unknown>)[spec.id];
    if (value === true || value === false) out[spec.id] = value;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * First write onto a strategy that has no set requires confirm, armed or not.
 * Later edits only change the confluence set. They do not touch signal_filters.
 */
export function nextAnalysisFilters(args: {
  readonly current: AnalysisFilterSet | null;
  readonly next: AnalysisFilterSet;
  readonly confirm: boolean;
}): { ok: true; value: AnalysisFilterSet } | { ok: false; reason: string } {
  const unknown = Object.keys(args.next).filter((id) => !SIGNALS.some((spec) => spec.id === id));
  if (unknown.length) return { ok: false, reason: "Unknown confluence filter." };
  if (!args.current && !args.confirm) {
    return { ok: false, reason: "Confirm before these defaults apply to this strategy." };
  }
  const value: Record<string, boolean> = {};
  for (const spec of SIGNALS) value[spec.id] = args.next[spec.id] !== false;
  return { ok: true, value };
}

function compares(spec: SignalSpec, value: number): boolean {
  return spec.defaultOp === "gte" ? value >= spec.defaultValue : value <= spec.defaultValue;
}

/** One filter. Null data is n/a and is left out of the score. */
export function scoreAnalysisFilter(spec: SignalSpec, reading: SignalReading | undefined): FilterScore {
  if (!reading || reading.value === null || !Number.isFinite(reading.value)) {
    const why = reading?.note ? ` (${reading.note})` : "";
    return { id: spec.id, label: spec.label, state: "na", weight: null, detail: `${spec.label}: n/a${why}` };
  }
  if (spec.kind === "blocker") {
    const flagged = reading.value >= 1;
    return {
      id: spec.id,
      label: spec.label,
      state: flagged ? "fail" : "pass",
      weight: flagged ? -1 : 1,
      detail: `${spec.label}: ${flagged ? "weighs against" : "clear"}${reading.note ? ` (${reading.note})` : ""}`,
    };
  }
  const ok = compares(spec, reading.value);
  return {
    id: spec.id,
    label: spec.label,
    state: ok ? "pass" : "fail",
    weight: ok ? 1 : -1,
    detail: `${spec.label}: ${Math.round(reading.value * 100) / 100} ${ok ? "agrees" : "weighs against"} the default`,
  };
}

export function scoreAnalysisFilters(
  readings: Readonly<Record<string, SignalReading | undefined>>,
  enabled: AnalysisFilterSet = defaultAnalysisFilters(),
): { readonly filters: readonly FilterScore[]; readonly score: number; readonly of: number } {
  const filters = SIGNALS.filter((spec) => enabled[spec.id] !== false).map((spec) => scoreAnalysisFilter(spec, readings[spec.id]));
  const scored = filters.filter((row) => row.weight !== null);
  return {
    filters,
    score: scored.reduce((sum, row) => sum + (row.weight ?? 0), 0),
    of: scored.length,
  };
}
