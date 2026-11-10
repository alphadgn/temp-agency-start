import { configHash } from "./suggestion-research";
import { historicalSuggestionConfig, replaySuggestionHistory, type HistoryPair, type HistoryWindow } from "./suggestion-history";
import { GRID, TRAIN_MONTHS, TEST_MONTHS } from "./exit-sweep";

export type WalkForwardFold = {
  trainFrom: number; trainTo: number; testTo: number;
  selectedHash: string | null; train: HistoryWindow | null; test: HistoryWindow | null;
  /** Every declared trial's training net, by configuration hash (for the deflated Sharpe). */
  trialTrainNets?: Record<string, number>;
  reasons: string[];
};
export type SuggestionWalkForward = {
  version: "reentry-selector-v1"; status: "available" | "waiting" | "blocked";
  familyHash: string; configurations: number; trainMonths: number; testMonths: number;
  folds: WalkForwardFold[]; reasons: string[];
};

/** Declared, bounded exit search. Entry, stops and trailing rules never change. */
export function suggestionExitFamily(config: unknown): unknown[] {
  const parsed = historicalSuggestionConfig.safeParse(config);
  if (!parsed.success) return [config];
  return [...new Set([parsed.data.exit.tpPct, ...GRID.tps])].map((tpPct) => ({
    ...parsed.data, sweep: null, exit: { ...parsed.data.exit, tpPct },
  }));
}

const monthAfter = (time: number, months: number) => {
  const d = new Date(time);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1);
};

/** Offline-capable train-only selector. Bounded server reads usually wait for coverage.
 * No trade creation, live authority, DSR claim or hypothetical boundary liquidation.
 */
export async function suggestionWalkForward(input: {
  configs: readonly unknown[]; pairs: readonly HistoryPair[]; budget: number;
  freezeAt: number; now: number; feeSource: string;
}): Promise<SuggestionWalkForward> {
  const parsed = input.configs.map((c) => historicalSuggestionConfig.safeParse(c));
  const familyHash = await configHash(input.configs);
  const result: SuggestionWalkForward = { version: "reentry-selector-v1", status: "waiting", familyHash,
    configurations: input.configs.length, trainMonths: TRAIN_MONTHS, testMonths: TEST_MONTHS, folds: [], reasons: [] };
  if (!input.configs.length || input.configs.length > 16 || parsed.some((p) => !p.success) ||
    !Number.isFinite(input.freezeAt) || !Number.isFinite(input.now) || input.freezeAt > input.now ||
    !Number.isFinite(input.budget) || input.budget <= 0) {
    return { ...result, status: "blocked", reasons: ["A complete bounded family of exact supported configurations, dates and budget is required."] };
  }
  const hashes = await Promise.all(input.configs.map(configHash));
  if (new Set(hashes).size !== hashes.length) return { ...result, status: "blocked", reasons: ["Duplicate configurations cannot count as independent search trials."] };
  const first = parsed[0];
  if (!first?.success) return result;
  const signalHash = await configHash(first.data.signal);
  for (const p of parsed) {
    if (p.success && await configHash(p.data.signal) !== signalHash) {
      return { ...result, status: "blocked", reasons: ["This exit selector requires the same exact entry configuration across the declared family."] };
    }
  }
  const tfMs = first.data.signal.tf * 60_000;
  const historicalPairs = input.pairs.map((p) => ({ ...p,
    minute: p.minute.filter((b) => b.t + 60_000 <= input.freezeAt),
    signal: p.signal.filter((b) => b.t + tfMs <= input.freezeAt),
  }));
  const coverage = replaySuggestionHistory({ config: input.configs[0], pairs: historicalPairs, budget: input.budget,
    freezeAt: input.freezeAt, now: input.freezeAt, feeSource: input.feeSource });
  if (coverage.status === "blocked") return { ...result, status: "blocked", reasons: coverage.reasons };
  const warmup = Math.max(first.data.signal.meanBars, first.data.signal.rsiPeriod + 1);
  const availableFrom = Math.max(...input.pairs.map((p) => Math.max(p.minute[0]?.t ?? Infinity,
    (p.signal[warmup]?.t ?? Infinity) + tfMs)));
  const availableTo = Math.min(input.freezeAt, input.now, ...input.pairs.map((p) => (p.minute.at(-1)?.t ?? -Infinity) + 60_000));
  // Start at the next month boundary; require complete calendar windows.
  let trainFrom = monthAfter(availableFrom, 1);
  if (!Number.isFinite(trainFrom) || monthAfter(trainFrom, TRAIN_MONTHS + TEST_MONTHS) > availableTo) {
    return { ...result, reasons: ["Walk-forward selection needs 12 complete training months followed by 3 complete test months before the forward holdout. Bounded history is insufficient."] };
  }
  const replay = (config: unknown, from: number, to: number) => replaySuggestionHistory({
    config, pairs: input.pairs.map((p) => ({ ...p,
      minute: p.minute.filter((b) => b.t + 60_000 <= to),
      signal: p.signal.filter((b) => b.t + tfMs <= to),
    })), budget: input.budget, freezeAt: from, now: to, feeSource: input.feeSource,
  });
  while (result.folds.length < 4) {
    const trainTo = monthAfter(trainFrom, TRAIN_MONTHS), testTo = monthAfter(trainTo, TEST_MONTHS);
    if (testTo > availableTo) break;
    const fold: WalkForwardFold = { trainFrom, trainTo, testTo, selectedHash: null, train: null, test: null, reasons: [] };
    const training = input.configs.map((config, i) => ({ hash: hashes[i] ?? "", config, replay: replay(config, trainFrom, trainTo) }));
    // Censored training for any trial makes the declared comparison incomplete.
    if (training.some((t) => t.replay.status !== "available" || !t.replay.holdout || t.replay.holdout.openAtEnd > 0 ||
      t.replay.holdout.from !== trainFrom || t.replay.holdout.to !== trainTo)) {
      fold.reasons.push("Incomplete or censored training in the declared family prevents a trustworthy selection.");
    } else {
      fold.trialTrainNets = Object.fromEntries(training.map((t) => [t.hash, t.replay.holdout?.netUsd ?? 0]));
      const eligible = training.filter((t) => (t.replay.holdout?.trades ?? 0) >= 20)
        .sort((a, b) => (b.replay.holdout?.netUsd ?? 0) - (a.replay.holdout?.netUsd ?? 0) || a.hash.localeCompare(b.hash));
      const pick = eligible[0];
      if (!pick) fold.reasons.push("No configuration has at least 20 completed training trades.");
      else {
        fold.selectedHash = pick.hash; fold.train = pick.replay.holdout;
        // Only the train-selected configuration is tested. Test results never select it.
        const test = replay(pick.config, trainTo, testTo);
        fold.test = test.holdout;
        if (test.status !== "available" || !test.holdout || test.holdout.openAtEnd > 0 ||
          test.holdout.from !== trainTo || test.holdout.to !== testTo) fold.reasons.push("Selected configuration's test result is incomplete or censored.");
      }
    }
    result.folds.push(fold);
    trainFrom = monthAfter(trainFrom, TEST_MONTHS);
  }
  result.status = result.folds.some((f) => f.reasons.length) ? "blocked" : "available";
  result.reasons.push("Train-only exit selection, at most four complete rolling tests. Each test starts flat; boundary-open positions block comparison.");
  result.reasons.push("Descriptive historical search only. The frozen forward holdout is excluded from every training and test window. Deflated Sharpe and live qualification remain outstanding.");
  return result;
}