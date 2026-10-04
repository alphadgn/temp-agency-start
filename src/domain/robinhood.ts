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
