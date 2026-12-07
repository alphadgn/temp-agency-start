/**
 * CFTC Traders in Financial Futures crowding for CME Bitcoin and Ether.
 * Percentile is the latest leveraged-fund net versus the stored weekly range.
 */

export const COT_MARKETS = {
  BTC: "133741",
  ETH: "146021",
} as const;

export interface CotPrint {
  readonly reportDate: string;
  readonly netManaged: number;
  readonly openInterest: number | null;
}

export interface CotPosition {
  readonly asset: "BTC" | "ETH";
  readonly percentile: number;
  readonly extreme: boolean;
  readonly netManaged: number;
  readonly reportDate: string;
  readonly weeks: number;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Rows from the public TFF dataset. Unknown markets are dropped. */
export function parseCotRows(payload: unknown): { BTC: CotPrint[]; ETH: CotPrint[] } {
  const rows = Array.isArray(payload) ? payload : [];
  const out = { BTC: [] as CotPrint[], ETH: [] as CotPrint[] };
  for (const row of rows) {
    const item = asRecord(row);
    if (!item) continue;
    const code = String(item["cftc_contract_market_code"] ?? "").trim();
    const asset = code === COT_MARKETS.BTC ? "BTC" : code === COT_MARKETS.ETH ? "ETH" : null;
    if (!asset) continue;
    const date = String(item["report_date_as_yyyy_mm_dd"] ?? "");
    const long = num(item["lev_money_positions_long"] ?? item["lev_money_positions_long_all"]);
    const short = num(item["lev_money_positions_short"] ?? item["lev_money_positions_short_all"]);
    if (!/^\d{4}-\d{2}-\d{2}/.test(date) || long === null || short === null) continue;
    out[asset].push({
      reportDate: date.slice(0, 10),
      netManaged: long - short,
      openInterest: num(item["open_interest_all"]),
    });
  }
  for (const asset of ["BTC", "ETH"] as const) {
    out[asset].sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  }
  return out;
}

/** (latest − min) / (max − min), in percent. Extreme at or outside 10 and 90. */
export function cotPosition(asset: "BTC" | "ETH", prints: readonly CotPrint[]): CotPosition | null {
  if (prints.length < 4) return null;
  const nets = prints.map((print) => print.netManaged);
  const latest = prints[prints.length - 1]!;
  const min = Math.min(...nets);
  const max = Math.max(...nets);
  if (max === min) return null;
  const percentile = ((latest.netManaged - min) / (max - min)) * 100;
  return {
    asset,
    percentile,
    extreme: percentile >= 90 || percentile <= 10,
    netManaged: latest.netManaged,
    reportDate: latest.reportDate,
    weeks: prints.length,
  };
}
