/**
 * Plan vs result: for each trade, did the price reach the stop or the target,
 * and did the exit follow? Pure: no I/O. Price crossings come from stored
 * candles (1-minute where kept); exits come from the venue's (or paper) fills.
 */

export interface PlanCandle {
  readonly t: number;
  readonly h: number;
  readonly l: number;
}

export interface Crossings {
  readonly stopHitAtMs: number | null;
  readonly targetHitAtMs: number | null;
}

/**
 * First candle (opening at or after `fromMs`, before `toMs`) whose range
 * touched the stop or the target. Long: low <= stop, high >= target. Short
 * (paper): high >= stop, low <= target.
 */
export function firstCrossings(args: {
  readonly side: "long" | "short";
  readonly stop: number | null;
  readonly target: number | null;
  readonly candles: readonly PlanCandle[];
  readonly fromMs: number;
  readonly toMs: number;
  readonly intervalMs: number;
}): Crossings {
  let stopHitAtMs: number | null = null;
  let targetHitAtMs: number | null = null;
  // The candle containing the entry counts only from the entry minute on.
  const start = args.fromMs - args.intervalMs + 1;
  for (const c of args.candles) {
    if (c.t < start || c.t >= args.toMs) continue;
    const at = Math.max(c.t, args.fromMs);
    if (stopHitAtMs === null && args.stop !== null && args.stop > 0) {
      if (args.side === "long" ? c.l <= args.stop : c.h >= args.stop) stopHitAtMs = at;
    }
    if (targetHitAtMs === null && args.target !== null && args.target > 0) {
      if (args.side === "long" ? c.h >= args.target : c.l <= args.target) targetHitAtMs = at;
    }
    if (stopHitAtMs !== null && targetHitAtMs !== null) break;
  }
  return { stopHitAtMs, targetHitAtMs };
}

export interface PlanRowInput {
  readonly side: "long" | "short";
  readonly status: string;
  readonly stop: number | null;
  readonly target: number | null;
  readonly closeReason: string | null;
  readonly exitAtMs: number | null;
  readonly exitPrice: number | null;
  /** When the exit was written to the record, if later than the fill. */
  readonly recordedAtMs: number | null;
  readonly crossings: Crossings;
  /** The exits engine's last note: the logged reason when a level was not acted on. */
  readonly lastNote: string | null;
  readonly venueName: string;
}

export interface PlanVerdict {
  readonly verdict: string;
  readonly followed: boolean | null;
  readonly reason: string | null;
  /** Exit price minus planned level, in the trade's favour positive. */
  readonly slippageUsdPerUnit: number | null;
  readonly slippagePct: number | null;
}

const LATE_MS = 5 * 60_000;

function hhmm(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

/** Which level governed the exit, the verdict, and why when the plan was not followed. */
export function planVerdict(r: PlanRowInput): PlanVerdict {
  const { stopHitAtMs: s, targetHitAtMs: t } = r.crossings;
  const firstHit: "stop" | "target" | null = s === null && t === null ? null : s !== null && (t === null || s <= t) ? "stop" : "target";
  const level = firstHit === "stop" ? r.stop : firstHit === "target" ? r.target : null;
  const slip = (lvl: number | null) => {
    if (lvl === null || r.exitPrice === null || !(lvl > 0)) return { usd: null, pct: null };
    const raw = r.side === "long" ? r.exitPrice - lvl : lvl - r.exitPrice;
    return { usd: raw, pct: (raw / lvl) * 100 };
  };
  const sell = r.side === "long" ? "sold" : "covered";
  const reasonIsStop = !!r.closeReason && /stop/i.test(r.closeReason);
  const reasonIsTarget = !!r.closeReason && /target|take/i.test(r.closeReason);

  if (r.status !== "closed") {
    if (firstHit === null) return { verdict: "Open, no level hit", followed: true, reason: null, slippageUsdPerUnit: null, slippagePct: null };
    const word = firstHit === "stop" ? "Stop" : "Target";
    return {
      verdict: `${word} hit, not executed`,
      followed: false,
      reason: r.lastNote ?? "no exit was logged",
      slippageUsdPerUnit: null,
      slippagePct: null,
    };
  }

  const governed = reasonIsStop ? r.stop : reasonIsTarget ? r.target : level;
  const sl = slip(governed);
  const late = r.recordedAtMs !== null && r.exitAtMs !== null && r.recordedAtMs - r.exitAtMs > LATE_MS;
  const lateNote = late ? `recorded late: the app wrote this exit at ${hhmm(r.recordedAtMs!)}` : null;

  if (firstHit === "stop" && reasonIsStop) {
    const delayed = s !== null && r.exitAtMs !== null && r.exitAtMs - s > LATE_MS;
    return {
      verdict: (delayed ? `Stop hit, ${sell} late` : `Stop hit, ${sell} at the stop`) + (late ? " (recorded late by the app)" : ""),
      followed: !delayed,
      reason: [delayed ? `${sell} ${Math.round((r.exitAtMs! - s!) / 60_000)} min after the stop was crossed` : null, lateNote].filter(Boolean).join("; ") || null,
      slippageUsdPerUnit: sl.usd,
      slippagePct: sl.pct,
    };
  }
  if (firstHit === "target" && reasonIsTarget) {
    const delayed = t !== null && r.exitAtMs !== null && r.exitAtMs - t > LATE_MS;
    return {
      verdict: (delayed ? `Target hit, ${sell} late` : `Target hit, ${sell} at the target`) + (late ? " (recorded late by the app)" : ""),
      followed: !delayed,
      reason: [delayed ? `${sell} ${Math.round((r.exitAtMs! - t!) / 60_000)} min after the target was reached` : null, lateNote].filter(Boolean).join("; ") || null,
      slippageUsdPerUnit: sl.usd,
      slippagePct: sl.pct,
    };
  }
  if (firstHit === null) {
    return { verdict: `Closed by ${r.closeReason ?? "another exit"}, no level hit`, followed: true, reason: lateNote, slippageUsdPerUnit: null, slippagePct: null };
  }
  // A level was crossed first but the trade closed some other way, or later.
  return {
    verdict: `${firstHit === "stop" ? "Stop" : "Target"} hit, closed by ${r.closeReason ?? "another exit"}`,
    followed: false,
    reason: [r.lastNote, lateNote].filter(Boolean).join("; ") || "no reason was logged",
    slippageUsdPerUnit: sl.usd,
    slippagePct: sl.pct,
  };
}
