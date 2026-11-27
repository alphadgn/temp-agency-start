import type { ScanListRow } from "@/domain/scan-pipeline";
import { WATCHLIST } from "@/domain/scan-watchlist";

/**
 * Mocked rows for tests of the market list. Not a route, not a market reading,
 * and not imported by the app.
 */
const LABELS = [
  ["base", "4h base"],
  ["spread", "Spread"],
  ["reward_risk", "R:R"],
  ["strength", "vs BTC"],
  ["alignment_1h", "1h"],
  ["alignment_1d", "Daily"],
  ["adx", "ADX"],
  ["macd", "MACD"],
  ["fibonacci", "Fib"],
  ["futures", "Futures"],
] as const;

type State = "pass" | "fail" | "na";

function checks(states: readonly State[]): ScanListRow["checks"] {
  return LABELS.map(([id, label], index) => ({
    id,
    label,
    state: states[index] ?? "na",
    detail: `${label}: mocked preview, not a live reading.`,
  }));
}

const indicators = { rsi14: 55, ema20: 100, ema50: 98, trend: "up" as const, volumeRatio: 1.1 };

function row(
  asset: string,
  input: Partial<ScanListRow> & { states?: readonly State[] } = {},
): ScanListRow {
  const pair = WATCHLIST.find((item) => item.asset === asset);
  if (!pair) throw new Error(`Unknown preview asset ${asset}`);
  const { states, checks: givenChecks, ...rest } = input;
  return {
    asset,
    pair: pair.altname,
    name: pair.name,
    createdAt: "2026-11-24T00:00:00.000Z",
    price: 100,
    lean: "no_trade",
    confidence: "low",
    setup: false,
    unavailable: false,
    reason: "Mocked preview. Not a live reading.",
    entryIdea: null,
    invalidation: null,
    indicators,
    ...rest,
    checks:
      givenChecks ??
      checks(states ?? ["fail", "fail", "fail", "na", "na", "na", "na", "na", "na", "na"]),
  };
}

const pass = [
  "pass",
  "pass",
  "pass",
  "pass",
  "pass",
  "pass",
  "pass",
  "pass",
  "pass",
  "pass",
] as const;

export const MOCK_SCAN_ROWS: readonly ScanListRow[] = [
  row("BTC", {
    lean: "long",
    confidence: "high",
    setup: true,
    price: 61374,
    entryIdea: "Pullback toward the 20-period EMA",
    invalidation: 60200,
    reason: "Mocked setup. 4h base, spread and reward to risk passed.",
    states: pass,
  }),
  row("ETH", {
    lean: "long",
    confidence: "medium",
    setup: true,
    price: 1714,
    entryIdea: "Pullback toward the 20-period EMA",
    invalidation: 1680,
    reason: "Mocked setup. Score checks lowered confidence. They did not block.",
    states: ["pass", "pass", "pass", "pass", "pass", "fail", "fail", "pass", "fail", "pass"],
  }),
  row("SOL", {
    lean: "short",
    confidence: "low",
    setup: true,
    price: 72.3,
    entryIdea: "Bounce toward the 20-period EMA failing",
    invalidation: 78,
    reason: "Mocked setup at low confidence.",
    states: ["pass", "pass", "pass", "fail", "fail", "fail", "fail", "fail", "fail", "pass"],
  }),
  row("BNB", {
    states: ["fail", "pass", "fail", "na", "na", "na", "na", "na", "na", "pass"],
    reason: "Mocked NO TRADE. The 4h base did not pass.",
  }),
  row("XRP", {
    states: ["pass", "fail", "pass", "pass", "pass", "pass", "pass", "pass", "pass", "pass"],
    reason: "Mocked NO TRADE. The spread is wider than 0.15%.",
  }),
  row("TRX", {
    states: ["pass", "pass", "fail", "pass", "na", "na", "na", "na", "na", "pass"],
    reason: "Mocked NO TRADE. Reward to risk is under 2:1 after fees.",
  }),
  row("HYPE", { states: ["fail", "fail", "fail", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("ZEC", { states: ["fail", "pass", "fail", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("XMR", { states: ["pass", "fail", "fail", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("DOGE", { states: ["fail", "pass", "pass", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("WBT", {
    unavailable: true,
    price: null,
    checks: [],
    reason: "Unavailable: mocked missing candle. The other coins still show.",
  }),
  row("LINK", { states: ["fail", "pass", "fail", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("ADA", {
    states: ["pass", "pass", "fail", "fail", "fail", "pass", "fail", "pass", "fail", "pass"],
  }),
  row("XLM", { states: ["fail", "fail", "fail", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("BCH", {
    states: ["pass", "fail", "pass", "pass", "fail", "pass", "pass", "fail", "pass", "pass"],
  }),
  row("NEAR", { states: ["fail", "pass", "fail", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("LTC", {
    states: ["pass", "pass", "fail", "pass", "pass", "fail", "fail", "pass", "fail", "pass"],
  }),
  row("CC", {
    states: ["fail", "pass", "fail", "na", "na", "na", "na", "na", "na", "na"],
    reason: "Mocked NO TRADE. No Kraken futures contract, marked n/a.",
  }),
  row("AVAX", { states: ["fail", "pass", "pass", "na", "na", "na", "na", "na", "na", "pass"] }),
  row("UNI", {
    states: ["pass", "fail", "fail", "pass", "fail", "fail", "pass", "fail", "fail", "pass"],
  }),
];
