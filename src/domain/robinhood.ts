/**
 * Robinhood Crypto Trading API: pure message construction and response
 * parsing. No I/O, no key material. Source: https://docs.robinhood.com/crypto/trading/
 *
 * Signature message (documented): `${apiKey}${timestamp}${path}${method}${body}`,
 * signed with the holder's Ed25519 private key, sent base64 in `x-signature`.
 * The body is omitted from the message for requests without a body.
 */

export const ROBINHOOD_BASE = "https://trading.robinhood.com";

export function robinhoodMessage(args: {
  apiKey: string;
  timestamp: number | string;
  path: string;
  method: "GET" | "POST";
  body?: string | undefined;
}): string {
  return `${args.apiKey}${args.timestamp}${args.path}${args.method}${args.body ?? ""}`;
}

const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : typeof v === "number" ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

export interface RhAccount {
  readonly accountNumber: string;
  readonly status: string;
  readonly buyingPowerUsd: number | null;
}

export function parseAccount(raw: unknown): RhAccount | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  // The accounts endpoint may answer with one object or a page of results.
  const a = Array.isArray(r["results"]) ? ((r["results"] as unknown[])[0] as Record<string, unknown>) : r;
  if (!a || typeof a["account_number"] !== "string") return null;
  const currency = String(a["buying_power_currency"] ?? "USD").toUpperCase();
  return {
    accountNumber: a["account_number"] as string,
    status: String(a["status"] ?? "unknown"),
    buyingPowerUsd: currency === "USD" ? num(a["buying_power"]) : null,
  };
}

export interface RhHolding {
  readonly asset: string;
  readonly quantity: number;
}

export function parseHoldings(raw: unknown): RhHolding[] {
  const results = (raw as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  const out: RhHolding[] = [];
  for (const h of results as Record<string, unknown>[]) {
    const q = num(h["total_quantity"]);
    if (typeof h["asset_code"] === "string" && q !== null && q > 0) out.push({ asset: h["asset_code"], quantity: q });
  }
  return out;
}

export interface RhTop {
  readonly symbol: string;
  readonly bid: number | null;
  readonly ask: number | null;
}

export function parseBestBidAsk(raw: unknown): RhTop[] {
  const results = (raw as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return (results as Record<string, unknown>[])
    .filter((r) => typeof r["symbol"] === "string")
    .map((r) => {
      const bid = num(r["bid_inclusive_of_sell_spread"]) ?? num(r["bid_price"]);
      const ask = num(r["ask_inclusive_of_buy_spread"]) ?? num(r["ask_price"]);
      return {
        symbol: r["symbol"] as string,
        bid: bid !== null && bid > 0 ? bid : null,
        ask: ask !== null && ask > 0 ? ask : null,
      };
    });
}

export interface RhExecution {
  readonly price: number;
  readonly quantity: number;
  readonly atMs: number;
}

export interface RhOrder {
  readonly id: string;
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly state: string;
  readonly filledQuantity: number;
  readonly averagePrice: number | null;
  /** v2 only. Absent on v1 orders, whose cost sits in the spread. */
  readonly feeChargedUsd: number | null;
  readonly executions: readonly RhExecution[];
}

export function parseOrder(raw: unknown): RhOrder | null {
  const r = raw as Record<string, unknown> | null;
  if (!r || typeof r["id"] !== "string") return null;
  const execs: RhExecution[] = [];
  for (const e of (Array.isArray(r["executions"]) ? r["executions"] : []) as Record<string, unknown>[]) {
    const price = num(e["effective_price"]);
    const quantity = num(e["quantity"]);
    const atMs = Date.parse(String(e["timestamp"] ?? ""));
    if (price !== null && price > 0 && quantity !== null && quantity > 0 && Number.isFinite(atMs)) {
      execs.push({ price, quantity, atMs });
    }
  }
  return {
    id: r["id"] as string,
    symbol: String(r["symbol"] ?? ""),
    side: r["side"] === "sell" ? "sell" : "buy",
    state: String(r["state"] ?? "unknown"),
    filledQuantity: num(r["filled_asset_quantity"]) ?? 0,
    averagePrice: num(r["average_price"]),
    feeChargedUsd: num(r["fee_charged"]),
    executions: execs,
  };
}

export interface RhFill {
  readonly symbol: string;
  readonly side: "buy" | "sell";
  readonly size: number;
  readonly price: number;
  readonly notionalUsd: number;
  readonly feeUsd: number;
  readonly orderId: string;
  readonly tradeId: string;
  readonly filledAt: string;
}

/**
 * One fill per execution Robinhood reports. Robinhood gives executions no id,
 * so the trade id is built from what it does report (order, time, quantity,
 * price): the same execution read twice yields the same id. The order-level
 * fee (v2) is split across executions by quantity; v1 reports no fee.
 */
export function executionsToFills(o: RhOrder): RhFill[] {
  const total = o.executions.reduce((s, e) => s + e.quantity, 0);
  return o.executions.map((e) => ({
    symbol: o.symbol,
    side: o.side,
    size: e.quantity,
    price: e.price,
    notionalUsd: e.price * e.quantity,
    feeUsd: o.feeChargedUsd !== null && total > 0 ? (o.feeChargedUsd * e.quantity) / total : 0,
    orderId: o.id,
    tradeId: `${o.id}:${e.atMs}:${e.quantity}:${e.price}`,
    filledAt: new Date(e.atMs).toISOString(),
  }));
}

/** Robinhood symbol (`BTC-USD`) to the Kraken pair used for public marks. */
export function krakenPairForRobinhood(symbol: string): string | null {
  const [base, quote] = symbol.toUpperCase().split("-");
  if (!base || quote !== "USD") return null;
  const map: Record<string, string> = { BTC: "XBT", DOGE: "XDG" };
  return `${map[base] ?? base}USD`;
}

/* ---------------------------------------------------------- the desk side */

export interface RhTradingPair {
  readonly symbol: string;
  readonly status: string;
  readonly minOrderSize: number | null;
  readonly maxOrderSize: number | null;
  readonly assetIncrement: number | null;
  readonly quoteIncrement: number | null;
}

/** GET /api/v1/crypto/trading/trading_pairs/ (paginated `results`). */
export function parseTradingPairs(raw: unknown): RhTradingPair[] {
  const results = (raw as { results?: unknown[] } | null)?.results;
  if (!Array.isArray(results)) return [];
  return (results as Record<string, unknown>[])
    .filter((r) => typeof r["symbol"] === "string")
    .map((r) => ({
      symbol: (r["symbol"] as string).toUpperCase(),
      status: String(r["status"] ?? "unknown").toLowerCase(),
      minOrderSize: num(r["min_order_size"]),
      maxOrderSize: num(r["max_order_size"]),
      assetIncrement: num(r["asset_increment"]),
      quoteIncrement: num(r["quote_increment"]),
    }));
}

/** A strategy asset (`BTC`, `XBT`, `ETH`) as a Robinhood symbol (`BTC-USD`). */
export function robinhoodSymbolForAsset(asset: string): string {
  const a = asset.trim().toUpperCase().replace(/[-/]?USD[CT]?$/, "");
  const map: Record<string, string> = { XBT: "BTC", XDG: "DOGE" };
  return `${map[a] ?? a}-USD`;
}

function decimals(step: number): number {
  const s = String(step);
  if (s.includes("e-")) return Number(s.split("e-")[1]);
  return s.includes(".") ? s.split(".")[1]!.length : 0;
}

export type RhSize =
  | { ok: true; quantity: number; limitPrice: number; costUsd: number }
  | { ok: false; reason: string };

/**
 * Size a buy against Robinhood's own pair rules: quantity rounded DOWN to the
 * asset increment, limit rounded UP to the quote increment (a buy that rounds
 * under the ask does not fill), min and max order size enforced.
 */
export function sizeRobinhoodOrder(args: { stakeUsd: number; ask: number; pair: RhTradingPair }): RhSize {
  const { stakeUsd, ask, pair } = args;
  if (!(ask > 0)) return { ok: false, reason: "Robinhood quoted no ask" };
  const q = pair.quoteIncrement && pair.quoteIncrement > 0 ? pair.quoteIncrement : 0.01;
  const limitPrice = Number((Math.ceil(ask / q - 1e-9) * q).toFixed(decimals(q)));
  const inc = pair.assetIncrement && pair.assetIncrement > 0 ? pair.assetIncrement : 1e-8;
  let quantity = Number((Math.floor(stakeUsd / limitPrice / inc + 1e-9) * inc).toFixed(decimals(inc)));
  if (pair.maxOrderSize !== null && quantity > pair.maxOrderSize) quantity = pair.maxOrderSize;
  if (!(quantity > 0)) {
    return { ok: false, reason: `a stake of $${stakeUsd.toFixed(2)} buys less than one ${pair.symbol} step of ${inc}` };
  }
  if (pair.minOrderSize !== null && quantity < pair.minOrderSize) {
    return { ok: false, reason: `Robinhood's minimum order on ${pair.symbol} is ${pair.minOrderSize} and this stake buys only ${quantity}` };
  }
  return { ok: true, quantity, limitPrice, costUsd: quantity * limitPrice };
}

/** (fair - cost) / cost in points of a percent: the same measure Kraken uses. */
export function spotEdgeAt(fairValue: number, costPrice: number): number {
  return ((fairValue - costPrice) / costPrice) * 100;
}

/**
 * Robinhood's v1 API charges no separate fee: the ask it quotes already
 * includes its spread. Kraken charges its taker rate on top of the ask.
 */
export const ROBINHOOD_V1_FEE_RATE = 0;

export interface VenueQuote {
  readonly ask: number;
  readonly feeRate: number;
}

export type SpotVenuePick =
  | { venue: "kraken" | "robinhood"; reason: string; krakenAllIn: number | null; robinhoodAllIn: number | null }
  | { venue: null; reason: string; krakenAllIn: null; robinhoodAllIn: null };

/**
 * For a TEMP posted to both spot venues: buy where one unit costs least after
 * fees. Ties go to Kraken (the venue with a reported per-fill fee). A venue
 * with no real quote cannot win; with neither, nothing is bought.
 */
export function chooseSpotVenue(q: { kraken: VenueQuote | null; robinhood: VenueQuote | null; robinhoodMissing?: string }): SpotVenuePick {
  const all = (v: VenueQuote | null) => (v && v.ask > 0 ? v.ask * (1 + v.feeRate) : null);
  const k = all(q.kraken);
  const r = all(q.robinhood);
  const fmt = (n: number) => n.toFixed(n < 1 ? 6 : 2);
  if (k === null && r === null) return { venue: null, reason: "neither venue quoted a usable ask", krakenAllIn: null, robinhoodAllIn: null };
  if (r === null) {
    return { venue: "kraken", reason: `Kraken: ${q.robinhoodMissing ?? "Robinhood quoted no ask"}; Kraken costs ${fmt(k!)} a unit after fees`, krakenAllIn: k, robinhoodAllIn: null };
  }
  if (k === null) {
    return { venue: "robinhood", reason: `Robinhood: Kraken quoted no ask; Robinhood costs ${fmt(r)} a unit (spread included, no separate fee)`, krakenAllIn: null, robinhoodAllIn: r };
  }
  return r < k
    ? { venue: "robinhood", reason: `Robinhood is cheaper after fees: ${fmt(r)} vs Kraken ${fmt(k)} a unit`, krakenAllIn: k, robinhoodAllIn: r }
    : { venue: "kraken", reason: `Kraken is ${r === k ? "level" : "cheaper"} after fees: ${fmt(k)} vs Robinhood ${fmt(r)} a unit`, krakenAllIn: k, robinhoodAllIn: r };
}

/**
 * Whether a Robinhood decision may go ahead at all. LIVE needs a stored,
 * verified key; without one the decision is a logged stand-aside.
 */
export function robinhoodGate(args: { execution: "paper" | "live"; connected: boolean }):
  | { ok: true; priceSource: "robinhood" | "kraken_public" }
  | { ok: false; standAside: string } {
  if (args.execution === "live") {
    return args.connected ? { ok: true, priceSource: "robinhood" } : { ok: false, standAside: "Robinhood not connected" };
  }
  return { ok: true, priceSource: args.connected ? "robinhood" : "kraken_public" };
}
