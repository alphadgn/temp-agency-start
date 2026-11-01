import { PROFIT_GATE } from "./exit-sweep";

/**
 * PLAYBOOK: setups that passed the full profitability gate, stored with the
 * exact entry conditions seen on their trades. Pure: deriving conditions,
 * matching current conditions, and the daily re-check's status changes.
 * An entry never touches a live strategy or an open trade.
 */

export type PlaybookStatus = "active" | "watch" | "removed";

export interface FeatureRange {
  readonly lo: number;
  readonly hi: number;
}

export interface PlaybookConditions {
  readonly asset: string;
  readonly venue: string;
  readonly timeframeMinutes: number | null;
  /** The setup's own entry signal must fire (strategy and its rule). */
  readonly signal: string;
  /** Indicator ranges at entry (10th to 90th percentile of the setup's trades). */
  readonly ranges: Readonly<Record<string, FeatureRange>>;
  /** UTC hours / weekdays allowed, only when the trades concentrated there; null = any. */
  readonly hoursUtc: readonly number[] | null;
  readonly weekdaysUtc: readonly number[] | null;
}

const quantile = (xs: readonly number[], q: number): number => {
  const s = [...xs].sort((a, b) => a - b);
  if (s.length === 0) return NaN;
  const i = (s.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return s[lo]! + (s[hi]! - s[lo]!) * (i - lo);
};

const r6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Concentrated set: the fewest values covering 80% of entries, if that is at most `max` values; else null (any). */
function concentrated(values: readonly number[], max: number): number[] | null {
  if (values.length < 10) return null;
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const keep: number[] = [];
  let covered = 0;
  for (const [v, c] of sorted) {
    keep.push(v);
    covered += c;
    if (covered >= values.length * 0.8) break;
  }
  return keep.length <= max ? keep.sort((a, b) => a - b) : null;
}

/** Entry conditions from the features recorded at each trade's entry. */
export function conditionsFromTrades(args: {
  readonly asset: string;
  readonly venue: string;
  readonly timeframeMinutes: number | null;
  readonly signal: string;
  readonly entries: readonly { readonly at: number; readonly features: Readonly<Record<string, number | null>> }[];
}): PlaybookConditions {
  const keys = new Set<string>();
  for (const e of args.entries) for (const [k, v] of Object.entries(e.features)) if (typeof v === "number" && Number.isFinite(v)) keys.add(k);
  const ranges: Record<string, FeatureRange> = {};
  for (const k of [...keys].sort()) {
    const vals = args.entries.map((e) => e.features[k]).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
    if (vals.length < 10) continue;
    ranges[k] = { lo: r6(quantile(vals, 0.1)), hi: r6(quantile(vals, 0.9)) };
  }
  const intraday = args.timeframeMinutes !== null && args.timeframeMinutes < 1440;
  return {
    asset: args.asset,
    venue: args.venue,
    timeframeMinutes: args.timeframeMinutes,
    signal: args.signal,
    ranges,
    hoursUtc: intraday ? concentrated(args.entries.map((e) => new Date(e.at).getUTCHours()), 12) : null,
    weekdaysUtc: concentrated(args.entries.map((e) => new Date(e.at).getUTCDay()), 4),
  };
}

export interface MatchResult {
  readonly match: boolean;
  /** Each condition checked, in plain words. */
  readonly why: string[];
}

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(1) : v.toFixed(3));

/** Current conditions against an entry: the signal fired, every range holds, and the hour and weekday are allowed. */
export function matchConditions(c: PlaybookConditions, now: { readonly at: number; readonly asset: string; readonly signalFired: boolean; readonly features: Readonly<Record<string, number | null>> }): MatchResult {
  const why: string[] = [];
  let ok = true;
  if (now.asset !== c.asset) return { match: false, why: [`asset ${now.asset} is not ${c.asset}`] };
  if (now.signalFired) why.push(`${c.signal} signal fired`);
  else { ok = false; why.push(`${c.signal} signal did not fire`); }
  for (const [k, r] of Object.entries(c.ranges)) {
    const v = now.features[k];
    if (typeof v !== "number" || !Number.isFinite(v)) { ok = false; why.push(`${k} unknown (needs ${fmt(r.lo)} to ${fmt(r.hi)})`); continue; }
    const inside = v >= r.lo - 1e-12 && v <= r.hi + 1e-12;
    if (!inside) ok = false;
    why.push(`${k} ${fmt(v)} ${inside ? "inside" : "outside"} ${fmt(r.lo)} to ${fmt(r.hi)}`);
  }
  const d = new Date(now.at);
  if (c.hoursUtc) {
    const h = d.getUTCHours();
    const inside = c.hoursUtc.includes(h);
    if (!inside) ok = false;
    why.push(`hour ${h} UTC ${inside ? "allowed" : "not in"} ${c.hoursUtc.join(",")}`);
  }
  if (c.weekdaysUtc) {
    const w = d.getUTCDay();
    const inside = c.weekdaysUtc.includes(w);
    if (!inside) ok = false;
    why.push(`weekday ${w} ${inside ? "allowed" : "not in"} ${c.weekdaysUtc.join(",")}`);
  }
  return { match: ok, why };
}

/* ---------------------------------------------------------- daily re-check */

/** Forward trades needed before the daily re-check gives a verdict. */
export const RECHECK_MIN_TRADES = 10;

export interface ForwardRecord {
  readonly trades: number;
  readonly netUsd: number;
  readonly profitFactor: number | null;
  readonly pLoss90: number | null;
}

/** Degrades below the gate when forward net <= 0, profit factor < 1.2, or the 90-day loss chance >= 40%. */
export function recheckVerdict(f: ForwardRecord): { verdict: "pass" | "fail" | "insufficient"; reasons: string[] } {
  if (f.trades < RECHECK_MIN_TRADES) return { verdict: "insufficient", reasons: [`${f.trades} forward trades, fewer than ${RECHECK_MIN_TRADES}: no verdict yet`] };
  const reasons: string[] = [];
  if (!(f.netUsd > 0)) reasons.push(`forward net $${f.netUsd.toFixed(2)} is not above $0`);
  if (f.profitFactor === null || f.profitFactor < PROFIT_GATE.minProfitFactor) reasons.push(`forward profit factor ${f.profitFactor ?? "n/a"} is below 1.2`);
  if (f.pLoss90 !== null && f.pLoss90 >= PROFIT_GATE.maxLossChance90) reasons.push(`90-day loss chance ${Math.round(f.pLoss90 * 100)}%, not below 40%`);
  return { verdict: reasons.length === 0 ? "pass" : "fail", reasons };
}

/** Active -> Watch on a failed re-check; Removed after two in a row; a pass restores Active. Removed is final; nothing is deleted. */
export function nextStatus(cur: { readonly status: PlaybookStatus; readonly consecutiveFails: number }, verdict: "pass" | "fail" | "insufficient"): { status: PlaybookStatus; consecutiveFails: number; changed: boolean } {
  if (cur.status === "removed" || verdict === "insufficient") return { status: cur.status, consecutiveFails: cur.consecutiveFails, changed: false };
  if (verdict === "pass") return { status: "active", consecutiveFails: 0, changed: cur.status !== "active" };
  const fails = cur.consecutiveFails + 1;
  const status: PlaybookStatus = fails >= 2 ? "removed" : "watch";
  return { status, consecutiveFails: fails, changed: status !== cur.status };
}
