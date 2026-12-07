import type { RuleCheck } from "./rule-check";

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

const K = "Kraken Trades (1-minute flow bars)";
const KO = "Kraken hourly candles";
const KF = "Kraken Futures public tickers";
const DB = "Deribit options (BTC/ETH only)";

export const SIGNALS: readonly SignalSpec[] = [
  { id: "analogue_p_tp", label: "Analogue P(take-profit before stop-loss)", unit: "%", kind: "filter", defaultOp: "gte", defaultValue: 55, min: 0, max: 100, step: 1, source: "stored hourly candles (kNN analogues)", use: "Require the share of the 20 most similar past setups that hit the take-profit before the stop-loss to be at least this.", term: "Pattern analogues (kNN)" },
  { id: "analogue_p_up", label: "Analogue P(up)", unit: "%", kind: "filter", defaultOp: "gte", defaultValue: 55, min: 0, max: 100, step: 1, source: "stored hourly candles (kNN analogues)", use: "Share of the 20 most similar past windows with a positive forward return.", term: "Pattern analogues (kNN)" },
  { id: "flow_imbalance", label: "Flow imbalance F (last 15 min)", unit: "", kind: "filter", defaultOp: "gte", defaultValue: 0.1, min: -1, max: 1, step: 0.05, source: K, use: "(buy - sell) / (buy + sell) aggressive notional; above 0 means buyers are lifting the ask.", term: "Order flow" },
  { id: "cvd", label: "CVD since 00:00 UTC", unit: "$", kind: "filter", defaultOp: "gte", defaultValue: 0, min: -1e9, max: 1e9, step: 1000, source: K, use: "Cumulative (buy - sell) aggressive notional since the UTC day began.", term: "CVD" },
  { id: "cvd_divergence", label: "CVD divergence (2 h)", unit: "", kind: "filter", defaultOp: "gte", defaultValue: 0, min: -1, max: 1, step: 1, source: K, use: "-1 bearish (price higher high, CVD lower high), +1 bullish, 0 none. 'At least 0' blocks bearish divergence.", term: "CVD" },
  { id: "large_print_share", label: "Large-print share (last hour)", unit: "%", kind: "filter", defaultOp: "lte", defaultValue: 40, min: 0, max: 100, step: 1, source: K, use: "Share of notional from trades above the p95 size.", term: "Order flow" },
  { id: "rvol", label: "RVOL (hourly)", unit: "x", kind: "filter", defaultOp: "gte", defaultValue: 1, min: 0, max: 50, step: 0.1, source: KO, use: "Last hour's volume over the 50-hour average.", term: "Relative volume (RVOL)" },
  { id: "vwap_distance", label: "VWAP distance", unit: "ATR", kind: "filter", defaultOp: "lte", defaultValue: 1, min: -10, max: 10, step: 0.1, source: KO, use: "(close - VWAP from 00:00 UTC) / ATR14. 'At most 1' avoids chasing far above VWAP.", term: "VWAP" },
  { id: "bollinger_z", label: "Bollinger z", unit: "sd", kind: "filter", defaultOp: "lte", defaultValue: 1.5, min: -5, max: 5, step: 0.1, source: KO, use: "(close - SMA20) / sd20.", term: "Bollinger Bands" },
  { id: "bollinger_squeeze", label: "Bollinger squeeze", unit: "", kind: "filter", defaultOp: "gte", defaultValue: 1, min: 0, max: 1, step: 1, source: KO, use: "1 when band width is below the 20th percentile of 120 hours.", term: "Bollinger Bands" },
  { id: "fibonacci_distance_pct", label: "Fibonacci retracement distance", unit: "%", kind: "filter", defaultOp: "lte", defaultValue: 1, min: 0, max: 100, step: 0.1, source: KO, use: "Absolute distance from the nearest 23.6/38.2/50/61.8/78.6% retracement of the latest confirmed swing leg in 120 closed hours. Potential reaction zone, not measured liquidity." },
  { id: "ichimoku_cloud_position", label: "Ichimoku cloud position", unit: "", kind: "filter", defaultOp: "gte", defaultValue: 1, min: -1, max: 1, step: 1, source: KO, use: "9/26/52 cloud, displaced 26 hours: -1 below, 0 inside, 1 above. At least 1 requires price above the current cloud. Missing cloud blocks an enabled filter." },
  { id: "macd_hist", label: "MACD histogram", unit: "% of price", kind: "filter", defaultOp: "gte", defaultValue: 0, min: -5, max: 5, step: 0.01, source: KO, use: "(EMA12 - EMA26) - EMA9 of it, as % of price. Above 0 = momentum turning up.", term: "MACD" },
  { id: "rv_regime", label: "Realised-vol percentile (24 h vs 90 d)", unit: "%", kind: "filter", defaultOp: "lte", defaultValue: 80, min: 0, max: 100, step: 1, source: KO, use: "Where today's 24 h realised vol sits among the last 90 days; above 80 is the high regime.", term: "Volatility clustering" },
  { id: "funding_z", label: "Funding crowding z (30 d)", unit: "z", kind: "filter", defaultOp: "lte", defaultValue: 2, min: -10, max: 10, step: 0.1, source: KF, use: "z-score of the perp funding rate; above 2 = crowded longs.", term: "Funding rate" },
  { id: "oi_long_liquidation", label: "OI/price quadrant: long liquidation", unit: "", kind: "blocker", defaultOp: "gte", defaultValue: 1, min: 0, max: 1, step: 1, source: KF, use: "Blocks a long entry while the last hour shows price down and open interest down (longs being closed).", term: "Open interest" },
  { id: "basis_bps", label: "Perp basis", unit: "bps", kind: "filter", defaultOp: "lte", defaultValue: 20, min: -500, max: 500, step: 1, source: `${KF} + Kraken spot`, use: "(perp mark - spot) / spot.", term: "Basis" },
  { id: "liquidation_cascade", label: "Liquidation-cascade proxy", unit: "", kind: "blocker", defaultOp: "gte", defaultValue: 1, min: 0, max: 1, step: 1, source: `${KF} open interest + Kraken Futures 15 m candles + stored Kraken spread`, use: "Flags when open interest fell over 5% in 15 minutes, the move was over 3 ATR, and the spread is wider than 3× the stored median. On the confluence score this is weight only. A strategy that still has the filter saved as a gate keeps that gate.", term: "Liquidation cascade" },
  { id: "gex", label: "Estimated dealer GEX", unit: "$M per 1%", kind: "filter", defaultOp: "gte", defaultValue: 0, min: -1e6, max: 1e6, step: 1, source: DB, use: "Estimated dealer gamma exposure (assumed sign convention). Positive = dealers dampen moves.", term: "Gamma exposure" },
  { id: "gamma_flip_distance", label: "Distance above gamma flip", unit: "%", kind: "filter", defaultOp: "gte", defaultValue: 0, min: -50, max: 50, step: 0.1, source: DB, use: "(spot - zero-gamma level) / spot.", term: "Gamma exposure" },
  { id: "max_pain_distance", label: "Distance from max pain", unit: "%", kind: "filter", defaultOp: "lte", defaultValue: 5, min: -50, max: 50, step: 0.1, source: DB, use: "(spot - max pain) / spot, nearest expiry.", term: "Max pain" },
  { id: "put_call", label: "Put/call open interest", unit: "x", kind: "filter", defaultOp: "lte", defaultValue: 1, min: 0, max: 10, step: 0.05, source: DB, use: "Put OI over call OI, all expiries.", term: "Put/call ratio" },
  { id: "iv_rv", label: "IV - RV (7 d)", unit: "pts", kind: "filter", defaultOp: "lte", defaultValue: 20, min: -100, max: 100, step: 1, source: `${DB} + ${KO}`, use: "At-the-money implied vol (expiry nearest 7 days) minus 7-day realised vol, vol points.", term: "Implied volatility" },
  { id: "wash_pump_guard", label: "Wash/pump guard", unit: "", kind: "blocker", defaultOp: "gte", defaultValue: 1, min: 0, max: 1, step: 1, source: `${KO} + Kraken Depth`, use: "Blocks entries when RVOL is above 10 with the price flat (under 0.2 ATR), or the hour moved over 5 ATR with under $50,000 of depth within 1%. Detects only; never trades.", term: "Wash trading" },
  { id: "spoof_guard", label: "Spoof-wall guard", unit: "", kind: "blocker", defaultOp: "gte", defaultValue: 1, min: 0, max: 1, step: 1, source: "Kraken Depth snapshots", use: "Flags a large wall that is present on one Depth snapshot and gone on the next before price reaches it. Needs two snapshots; until then the reading is unavailable. The confluence score treats that as n/a. A strategy that saved this filter as a gate still fails closed while it is unavailable.", term: "Spoofing" },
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
