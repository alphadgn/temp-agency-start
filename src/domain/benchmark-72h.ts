/**
 * 72-hour benchmark improvement checker. Pure: QC-scored reviews and closed
 * positions in, consecutive 72h epochs out. An epoch with no closed trades
 * has unknown expectancy (never 0). Two consecutive declining epochs raise
 * the degradation alert.
 */
export const EPOCH_MS = 72 * 60 * 60 * 1000;
export const EXPECTANCY_HURDLE_PCT = 0.5;

export interface ScoredReview { readonly at: string; readonly passed: boolean; readonly score: number }
export interface ClosedTrade { readonly at: string; readonly realisedUsd: number; readonly costUsd: number | null }
export type EpochStatus = "PASS" | "FAIL" | "BASE" | "NO DATA";
export interface Epoch {
  readonly index: number; readonly start: string; readonly end: string;
  readonly reviews: number; readonly qcPassRate: number | null; readonly meanScore: number | null;
  readonly trades: number; readonly expectancyPct: number | null;
  readonly deltaPct: number | null; readonly passRateDelta: number | null; readonly status: EpochStatus;
}
export interface Benchmark { readonly epochs: readonly Epoch[]; readonly consecutivePass: number; readonly degradation: boolean; readonly lineItem: string }

const r2 = (v: number) => Math.round(v * 100) / 100;

export function buildEpochs(reviews: readonly ScoredReview[], trades: readonly ClosedTrade[], now: number, count = 10): Benchmark {
  const epochs: Epoch[] = [];
  let prev: Epoch | null = null;
  for (let i = count - 1; i >= 0; i--) {
    const end = now - i * EPOCH_MS, start = end - EPOCH_MS;
    const inWin = (iso: string) => { const t = Date.parse(iso); return t >= start && t < end; };
    const rv = reviews.filter((r) => inWin(r.at));
    const tr = trades.filter((t) => inWin(t.at) && t.costUsd !== null && t.costUsd > 0);
    const qcPassRate = rv.length ? r2((rv.filter((r) => r.passed).length / rv.length) * 100) : null;
    const meanScore = rv.length ? r2(rv.reduce((s, r) => s + r.score, 0) / rv.length) : null;
    const expectancyPct = tr.length ? r2(tr.reduce((s, t) => s + (t.realisedUsd / t.costUsd!) * 100, 0) / tr.length) : null;
    const deltaPct = prev?.expectancyPct != null && expectancyPct !== null ? r2(expectancyPct - prev.expectancyPct) : null;
    const passRateDelta = prev?.qcPassRate != null && qcPassRate !== null ? r2(qcPassRate - prev.qcPassRate) : null;
    let status: EpochStatus;
    if (expectancyPct === null && qcPassRate === null) status = "NO DATA";
    else if (deltaPct === null && passRateDelta === null) status = "BASE";
    else {
      const declining = (deltaPct ?? 0) < 0 || (passRateDelta ?? 0) < 0;
      status = !declining && (expectancyPct === null || expectancyPct >= EXPECTANCY_HURDLE_PCT || (deltaPct ?? 0) > 0) ? "PASS" : "FAIL";
    }
    const e: Epoch = { index: count - i, start: new Date(start).toISOString(), end: new Date(end).toISOString(), reviews: rv.length, qcPassRate, meanScore, trades: tr.length, expectancyPct, deltaPct, passRateDelta, status };
    epochs.push(e);
    if (status !== "NO DATA") prev = e;
  }
  let consecutivePass = 0;
  for (const e of [...epochs].reverse()) { if (e.status === "NO DATA") continue; if (e.status !== "PASS") break; consecutivePass++; }
  const scored = epochs.filter((e) => e.status === "PASS" || e.status === "FAIL");
  const degradation = scored.length >= 2 && scored.slice(-2).every((e) => e.status === "FAIL");
  const cur = epochs.at(-1)!;
  const fmt = (v: number | null, unit: string) => (v === null ? "unknown" : `${v > 0 ? "+" : ""}${v}${unit}`);
  const lineItem = `Epoch ${cur.index} (${cur.start.slice(0, 16).replace("T", " ")} to ${cur.end.slice(0, 16).replace("T", " ")} UTC): ${cur.status}. ` +
    `Expectancy ${fmt(cur.expectancyPct, "%")} over ${cur.trades} closed trades (delta ${fmt(cur.deltaPct, "%")}). ` +
    `QC pass rate ${cur.qcPassRate === null ? "unknown" : `${cur.qcPassRate}%`} over ${cur.reviews} reviews (delta ${fmt(cur.passRateDelta, " pts")}). ` +
    `Consecutive passing epochs: ${consecutivePass}.${degradation ? " DEGRADATION ALERT: two consecutive declining epochs." : ""}`;
  return { epochs, consecutivePass, degradation, lineItem };
}
