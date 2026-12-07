/**
 * CFTC Commitments of Traders for CME Bitcoin and Ether. Weekly, stale,
 * and only a slow confluence read. Other commodities are not parsed.
 */

export type CotMarket = "BTC" | "ETH";
export type CotExtreme = "crowded_long" | "crowded_short" | "neutral" | "na";

export interface CotObservation {
  readonly market: CotMarket;
  readonly reportDate: string;
  readonly net: number;
}

export interface CotPosition {
  readonly market: CotMarket;
  readonly reportDate: string | null;
  readonly net: number | null;
  readonly percentile: number | null;
  readonly extreme: CotExtreme;
  readonly weeks: number;
}

const EMPTY = (market: CotMarket): CotPosition => ({ market, reportDate: null, net: null, percentile: null, extreme: "na", weeks: 0 });

function marketOf(name: string): CotMarket | null {
  const text = name.toUpperCase();
  if (text.includes("MICRO")) return null;
  const cme = text.includes("CHICAGO MERCANTILE EXCHANGE") || text.includes("CME");
  if (!cme) return null;
  if (text.includes("BITCOIN")) return "BTC";
  if (text.includes("ETHER") || text.includes("ETHEREUM")) return "ETH";
  return null;
}

function num(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value.replace(/,/g, "")) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** TFF or disaggregated rows. Micro contracts and non-CME markets are dropped. */
export function parseCftcRows(rows: readonly Record<string, unknown>[]): CotObservation[] {
  const out: CotObservation[] = [];
  for (const row of rows) {
    const name = String(row["market_and_exchange_names"] ?? row["market"] ?? "");
    const market = marketOf(name);
    if (!market) continue;
    const date = String(row["report_date_as_yyyy_mm_dd"] ?? row["report_date"] ?? "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const long = num(row["lev_money_positions_long"] ?? row["m_money_positions_long_all"] ?? row["noncomm_positions_long_all"]);
    const short = num(row["lev_money_positions_short"] ?? row["m_money_positions_short_all"] ?? row["noncomm_positions_short_all"]);
    if (long === null || short === null) continue;
    out.push({ market, reportDate: date, net: long - short });
  }
  return out.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
}

/** Percentile of the latest net among the stored weeks. Extremes are the outer 10%. Fewer than 8 weeks is n/a. */
export function cotPosition(rows: readonly CotObservation[], market: CotMarket): CotPosition {
  const series = rows.filter((row) => row.market === market).sort((a, b) => a.reportDate.localeCompare(b.reportDate));
  const latest = series.at(-1);
  if (!latest || series.length < 8) return { ...EMPTY(market), weeks: series.length, reportDate: latest?.reportDate ?? null, net: latest?.net ?? null };
  const atOrBelow = series.filter((row) => row.net <= latest.net).length;
  const percentile = (atOrBelow / series.length) * 100;
  const extreme: CotExtreme = percentile >= 90 ? "crowded_long" : percentile <= 10 ? "crowded_short" : "neutral";
  return { market, reportDate: latest.reportDate, net: latest.net, percentile: Math.round(percentile * 10) / 10, extreme, weeks: series.length };
}
