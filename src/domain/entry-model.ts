/**
 * Entry-signal prediction model, pure. A regularised logistic regression on
 * features read at the entry moment (only data closed before the decision),
 * trained walk-forward (12 months train, 3 months test), plus the metrics the
 * founder asked for: out-of-sample AUC, calibration, Brier, conditional
 * win-rate tables and the profit of taking only trades whose predicted
 * P(profit) clears a threshold chosen on the training data.
 *
 * The score is a gate on top of a strategy's own signal (signal AND score >=
 * threshold) and is ENFORCED only when the stored model passed the
 * profitability gate out of sample; otherwise it is shadow: logged, never
 * blocking. No function here reads a clock or the network.
 */

export interface LogisticModel {
  readonly features: readonly string[];
  readonly mean: readonly number[];
  readonly sd: readonly number[];
  /** Intercept first, then one weight per standardised feature. */
  readonly weights: readonly number[];
  readonly lambda: number;
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-Math.max(-35, Math.min(35, z))));

/** Missing values (null/NaN) are replaced by the training mean, i.e. 0 after standardising. */
export function standardiser(rows: readonly (readonly (number | null)[])[], k: number): { mean: number[]; sd: number[] } {
  const mean = new Array<number>(k).fill(0);
  const sd = new Array<number>(k).fill(1);
  for (let j = 0; j < k; j++) {
    let n = 0, s = 0, s2 = 0;
    for (const r of rows) {
      const v = r[j];
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      n++; s += v; s2 += v * v;
    }
    if (n > 0) {
      mean[j] = s / n;
      const varr = s2 / n - mean[j]! * mean[j]!;
      sd[j] = varr > 1e-12 ? Math.sqrt(varr) : 1;
    }
  }
  return { mean, sd };
}

function stdRow(r: readonly (number | null)[], mean: readonly number[], sd: readonly number[]): number[] {
  return r.map((v, j) => (v === null || v === undefined || !Number.isFinite(v) ? 0 : (v - mean[j]!) / sd[j]!));
}

/** L2-regularised logistic regression by Newton's method (IRLS). The intercept is not penalised. */
export function fitLogistic(features: readonly string[], rows: readonly (readonly (number | null)[])[], labels: readonly number[], lambda = 1, iterations = 25): LogisticModel {
  const k = features.length;
  const { mean, sd } = standardiser(rows, k);
  const X = rows.map((r) => [1, ...stdRow(r, mean, sd)]);
  const p = k + 1;
  let w = new Array<number>(p).fill(0);
  const n = X.length;
  if (n === 0) return { features, mean, sd, weights: w, lambda };
  for (let it = 0; it < iterations; it++) {
    const g = new Array<number>(p).fill(0);
    const H: number[][] = Array.from({ length: p }, () => new Array<number>(p).fill(0));
    for (let i = 0; i < n; i++) {
      const x = X[i]!;
      let z = 0;
      for (let j = 0; j < p; j++) z += w[j]! * x[j]!;
      const mu = sigmoid(z);
      const r = mu - labels[i]!;
      const s = Math.max(mu * (1 - mu), 1e-9);
      for (let a = 0; a < p; a++) {
        g[a]! += r * x[a]!;
        const xa = x[a]! * s;
        for (let b = a; b < p; b++) H[a]![b]! += xa * x[b]!;
      }
    }
    for (let a = 0; a < p; a++) {
      for (let b = 0; b < a; b++) H[a]![b] = H[b]![a]!;
      if (a > 0) { g[a]! += lambda * w[a]!; H[a]![a]! += lambda; }
      H[a]![a]! += 1e-9;
    }
    const step = solve(H, g);
    if (!step) break;
    let maxStep = 0;
    w = w.map((v, j) => { maxStep = Math.max(maxStep, Math.abs(step[j]!)); return v - step[j]!; });
    if (maxStep < 1e-7) break;
  }
  return { features, mean, sd, weights: w, lambda };
}

/** Gaussian elimination with partial pivoting; null when singular. */
function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    if (Math.abs(M[piv]![c]!) < 1e-14) return null;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    for (let r = c + 1; r < n; r++) {
      const f = M[r]![c]! / M[c]![c]!;
      if (f === 0) continue;
      for (let k = c; k <= n; k++) M[r]![k]! -= f * M[c]![k]!;
    }
  }
  const x = new Array<number>(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r]![n]!;
    for (let k = r + 1; k < n; k++) s -= M[r]![k]! * x[k]!;
    x[r] = s / M[r]![r]!;
  }
  return x;
}

export function predict(m: LogisticModel, row: readonly (number | null)[]): number {
  const x = stdRow(row, m.mean, m.sd);
  let z = m.weights[0]!;
  for (let j = 0; j < x.length; j++) z += m.weights[j + 1]! * x[j]!;
  return sigmoid(z);
}

/** Feature row in the model's order from a named feature record (unknown names are null). */
export function rowFor(m: Pick<LogisticModel, "features">, f: Readonly<Record<string, number | null | undefined>>): (number | null)[] {
  return m.features.map((k) => { const v = f[k]; return v === undefined || v === null || !Number.isFinite(v) ? null : v; });
}

/** Area under the ROC curve (Mann-Whitney), ties counted half. Null without both classes. */
export function auc(scores: readonly number[], labels: readonly number[]): number | null {
  const idx = scores.map((s, i) => [s, labels[i]!] as const).sort((a, b) => a[0] - b[0]);
  let pos = 0, neg = 0, rankSum = 0;
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1]![0] === idx[i]![0]) j++;
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) if (idx[k]![1] === 1) { rankSum += avgRank; pos++; } else neg++;
    i = j + 1;
  }
  if (pos === 0 || neg === 0) return null;
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function brier(scores: readonly number[], labels: readonly number[]): number | null {
  if (scores.length === 0) return null;
  let s = 0;
  for (let i = 0; i < scores.length; i++) s += (scores[i]! - labels[i]!) ** 2;
  return s / scores.length;
}

/** Reliability table: predicted vs observed win rate in equal-count bins. */
export function calibration(scores: readonly number[], labels: readonly number[], bins = 10): { predicted: number; observed: number; n: number }[] {
  const idx = scores.map((s, i) => [s, labels[i]!] as const).sort((a, b) => a[0] - b[0]);
  const out: { predicted: number; observed: number; n: number }[] = [];
  const size = Math.ceil(idx.length / bins);
  for (let b = 0; b < idx.length; b += size) {
    const part = idx.slice(b, b + size);
    if (part.length === 0) continue;
    out.push({ predicted: part.reduce((a, x) => a + x[0], 0) / part.length, observed: part.reduce((a, x) => a + x[1], 0) / part.length, n: part.length });
  }
  return out;
}

/** Win rate and mean P&L by quantile bucket of one feature (conditional win-rate table). */
export function bucketTable(values: readonly (number | null)[], labels: readonly number[], pnl: readonly number[], buckets = 5): { from: number; to: number; n: number; winRate: number; meanPnl: number }[] {
  const idx = values.map((v, i) => [v, i] as const).filter((x): x is readonly [number, number] => x[0] !== null && Number.isFinite(x[0])).sort((a, b) => a[0] - b[0]);
  const out: { from: number; to: number; n: number; winRate: number; meanPnl: number }[] = [];
  const size = Math.ceil(idx.length / buckets);
  for (let b = 0; b < idx.length; b += size) {
    const part = idx.slice(b, b + size);
    if (part.length === 0) continue;
    out.push({
      from: part[0]![0], to: part.at(-1)![0], n: part.length,
      winRate: part.reduce((a, x) => a + labels[x[1]]!, 0) / part.length,
      meanPnl: part.reduce((a, x) => a + pnl[x[1]]!, 0) / part.length,
    });
  }
  return out;
}

/**
 * The threshold chosen on TRAINING predictions only: the grid value with the
 * best total training P&L among trades it keeps, needing at least `minTrades`
 * kept. Null = no threshold beats taking nothing.
 */
export function pickThreshold(scores: readonly number[], pnl: readonly number[], minTrades = 20, grid: readonly number[] = Array.from({ length: 41 }, (_, i) => 0.3 + i * 0.01)): { threshold: number; trainPnl: number; kept: number } | null {
  let best: { threshold: number; trainPnl: number; kept: number } | null = null;
  for (const t of grid) {
    let s = 0, n = 0;
    for (let i = 0; i < scores.length; i++) if (scores[i]! >= t) { s += pnl[i]!; n++; }
    if (n < minTrades) continue;
    if (!best || s > best.trainPnl) best = { threshold: t, trainPnl: s, kept: n };
  }
  return best;
}

/** Enforce, or only log? Enforced only when the stored model passed the gate and the holder set a threshold. */
export function entryScoreDecision(args: { readonly score: number | null; readonly threshold: number | null; readonly modelPasses: boolean }): { readonly allow: boolean; readonly enforced: boolean; readonly detail: string } {
  if (args.score === null) return { allow: true, enforced: false, detail: "entry score not available: shadow mode, not enforced" };
  const s = `entry score ${(args.score * 100).toFixed(1)}%`;
  if (!args.modelPasses) return { allow: true, enforced: false, detail: `${s} (shadow: the model has not passed the profitability gate, so it is logged and not enforced)` };
  if (args.threshold === null) return { allow: true, enforced: false, detail: `${s} (no threshold set)` };
  const ok = args.score >= args.threshold;
  return { allow: ok, enforced: true, detail: `${s} ${ok ? "≥" : "<"} threshold ${(args.threshold * 100).toFixed(1)}%${ok ? "" : ": entry refused"}` };
}
