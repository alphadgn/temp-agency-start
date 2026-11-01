/**
 * The one naming source for strategy labels: pickers, chart legends and
 * filters, the backtest chart, Back 2 the Future, the paper tournament, the
 * Playbook, notifications, emails, the Help Desk and the Employment Record
 * all show a strategy through these functions. Pure.
 *
 * Stored names are kept current (house saves use these constants), and older
 * stored text (history rows, legacy names) is mapped at display time by
 * `strategyDisplayName`, so one strategy never appears under two names.
 */

export const STRATEGY_NAMES = {
  /** The founder's armed live Re-entry strategy, and the house Re-entry family. */
  reentry: "Re-entry strategy",
  myKraken: "My Kraken strategy",
  pullback: "Perfect Pullback",
  hedgeFlow: "The Hedge Point (Order-Flow)",
  /** The paper-only limit + trail copy; the research agent built from it is Re-entry6. */
  limitTrailPaper: "Re-entry6 (limit + trail, paper)",
} as const;

export const ARMED_SUFFIX = " (armed)";

/** Research agents (paper tournament entrants) are numbered per family: Re-entry1, Pullback2, Hedge Point1, Kalshi1. */
export type AgentFamily = "Re-entry" | "Pullback" | "Hedge Point" | "Kalshi";

export const agentName = (family: AgentFamily, n: number): string => `${family}${n}`;

/** The next number in a family after every one already used (retired agents included): numbers are never reused. */
export function nextAgentName(family: AgentFamily, names: readonly string[]): string {
  const re = new RegExp(`^${family.replace(/[-]/g, "\\-")}(\\d+)\\b`);
  let max = 0;
  for (const n of names) {
    const m = re.exec(n.trim());
    if (m) max = Math.max(max, Number(m[1]));
  }
  return agentName(family, max + 1);
}

const LEGACY: readonly (readonly [RegExp, (m: RegExpExecArray) => string])[] = [
  [/^re-?entry( strategy)?$/i, () => STRATEGY_NAMES.reentry],
  [/^perfect pullback( strategy)?$/i, () => STRATEGY_NAMES.pullback],
  [/^re-?entry:? limit \+ trail \(paper\)$/i, () => STRATEGY_NAMES.limitTrailPaper],
  [/^(the )?hedge point\b.*order[- ]?flow( only)?\)?$/i, () => STRATEGY_NAMES.hedgeFlow],
  [/^hedge point sweep #(\d+)$/i, (m) => agentName("Hedge Point", Number(m[1]))],
  [/^pullback sweep #(\d+)$/i, (m) => agentName("Pullback", Number(m[1]))],
  [/^re-?entry \(daily\) sweep #(\d+)$/i, (m) => agentName("Re-entry", Number(m[1]))],
  [/^kalshi prediction-market model$/i, () => agentName("Kalshi", 1)],
];

/** The current name for a stored strategy name (an "(armed)" suffix is dropped; `strategyLabel` adds it back from the flag). */
export function strategyDisplayName(name: string | null | undefined): string {
  const n = (name ?? "").trim().replace(/\s*\(armed\)$/i, "");
  if (n === "") return "Unnamed strategy";
  for (const [re, to] of LEGACY) {
    const m = re.exec(n);
    if (m) return to(m);
  }
  return n;
}

/** What every picker, legend and heading shows: the current name, plus "(armed)" on the armed one. */
export function strategyLabel(s: { readonly name: string | null | undefined; readonly armed?: boolean | null }): string {
  return `${strategyDisplayName(s.name)}${s.armed ? ARMED_SUFFIX : ""}`;
}

export interface NamedStrategy {
  readonly id: string;
  readonly name: string;
  readonly armed: boolean;
  /** Everything that makes two strategies behave differently (kind + settings). Same fingerprint = the same strategy. */
  readonly fingerprint: string;
}

/**
 * A strategy list for display. The same strategy saved twice (same name and
 * same fingerprint, different ids) is shown once, keeping the armed one, then
 * the oldest position in the list. Two genuinely different strategies that
 * share a name both stay and get a distinguishing " (copy N)" so no label
 * repeats. Order is kept, armed first.
 */
export function uniqueStrategyOptions<T extends NamedStrategy>(list: readonly T[]): (T & { readonly label: string })[] {
  const ordered = [...list].map((s, i) => ({ s, i })).sort((a, b) => Number(b.s.armed) - Number(a.s.armed) || a.i - b.i).map((x) => x.s);
  const seen = new Set<string>();
  const kept: T[] = [];
  for (const s of ordered) {
    const key = `${strategyDisplayName(s.name)}\u0000${s.fingerprint}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kept.push(s);
  }
  const count = new Map<string, number>();
  return kept.map((s) => {
    const base = strategyDisplayName(s.name);
    const n = (count.get(base) ?? 0) + 1;
    count.set(base, n);
    const name = n === 1 ? base : `${base} (copy ${n})`;
    return { ...s, label: `${name}${s.armed ? ARMED_SUFFIX : ""}` };
  });
}

/** A stable fingerprint from a strategy's kind and settings; free-text notes are ignored. */
export function strategyFingerprint(kind: string, settings: unknown): string {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        if (k === "notes") continue;
        out[k] = strip((v as Record<string, unknown>)[k]);
      }
      return out;
    }
    return v;
  };
  return `${kind}:${JSON.stringify(strip(settings))}`;
}
