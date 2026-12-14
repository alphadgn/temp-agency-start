/**
 * Reads the stated fields out of a TradingView alert. Pure, no I/O.
 *
 * The alert text is outside, untrusted data. The parser copies out only
 * what the message says in so many words: a symbol, a side, an event and a
 * few numbers. A field the message does not carry stays null. Nothing is
 * inferred, converted into an order, or sized. The result is review-only:
 * this module has no order, proposal or paper type in it at all.
 */
import { SIGNAL_STALE_MS, type SignalBodyKind, type SignalEventStatus } from "@/domain/signal-intake";

export type SignalDirection = "buy" | "sell" | "long" | "short" | "flat";
export type SignalEventType = "entry" | "exit" | "take_profit" | "stop_loss";

export interface ParsedSignal {
  readonly symbol: string | null;
  readonly exchange: string | null;
  readonly timeframe: string | null;
  readonly direction: SignalDirection | null;
  readonly eventType: SignalEventType | null;
  /** When the alert says it fired. Null unless the message carries a fire time. */
  readonly signalAt: string | null;
  /** Other stated details: price, stop, take_profit, quantity, bar_time, strategy, comment, order_id. */
  readonly fields: Readonly<Record<string, string | number>>;
}

export const EMPTY_SIGNAL: ParsedSignal = {
  symbol: null, exchange: null, timeframe: null, direction: null, eventType: null, signalAt: null, fields: {},
};

const ALIASES = {
  symbol: ["ticker", "symbol", "pair", "instrument", "asset", "market", "tickerid", "syminfoticker"],
  exchange: ["exchange"],
  timeframe: ["interval", "timeframe", "tf", "resolution"],
  side: ["action", "side", "direction", "signal", "orderaction", "strategyorderaction", "position", "marketposition", "strategymarketposition"],
  price: ["price", "close", "entry", "entryprice", "orderprice", "strategyorderprice", "limit", "limitprice"],
  stop: ["stop", "sl", "stoploss", "stopprice", "stoplossprice"],
  takeProfit: ["tp", "takeprofit", "target", "tp1", "takeprofitprice", "targetprice"],
  quantity: ["qty", "quantity", "contracts", "size", "amount", "strategyordercontracts"],
  firedAt: ["timenow", "timestamp", "firedat", "alerttime"],
  barTime: ["time", "bartime"],
  strategy: ["strategy", "strategyname", "indicator", "name"],
  comment: ["comment", "strategyordercomment", "message", "text", "alert", "note"],
  orderId: ["orderid", "strategyorderid", "id"],
} as const;

type Flat = Map<string, string | number | boolean>;

function normKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Leaf keys and dotted paths, first one wins. Depth and size are capped. */
function flatten(value: unknown, out: Flat, path: string, depth: number): void {
  if (depth > 4 || out.size > 200) return;
  if (value === null || typeof value !== "object" || Array.isArray(value)) return;
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    const leaf = normKey(key);
    const full = normKey(`${path}${key}`);
    if (typeof item === "string" || typeof item === "number" || typeof item === "boolean") {
      if (leaf && !out.has(leaf)) out.set(leaf, item);
      if (full && !out.has(full)) out.set(full, item);
    } else {
      flatten(item, out, `${path}${key}.`, depth + 1);
    }
  }
}

function pick(flat: Flat, keys: readonly string[]): string | number | null {
  for (const key of keys) {
    const value = flat.get(key);
    if (typeof value === "number") return value;
    if (typeof value === "string" && value.trim() !== "" && !value.includes("{{")) return value.trim();
  }
  return null;
}

function positive(value: string | number | null): number | null {
  if (value === null) return null;
  const n = typeof value === "number" ? value : Number(value.replace(/[$,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function shortText(value: string | number | null, max = 200): string | null {
  if (value === null) return null;
  const text = String(value).replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : null;
}

const SYMBOL_SHAPE = /^[A-Z0-9._/!-]{1,32}$/;
const FIELD_WORDS = new Set(["TP", "SL", "TF", "PRICE", "ENTRY", "STOP", "TARGET", "TICKER", "SYMBOL", "ACTION", "SIDE", "TIME", "HTTP", "HTTPS"]);

function symbolOf(value: string | number | null): { symbol: string | null; exchange: string | null } {
  if (typeof value !== "string") return { symbol: null, exchange: null };
  const text = value.trim().toUpperCase();
  const parts = text.split(":");
  const symbol = parts.length === 2 ? (parts[1] ?? "") : text;
  const exchange = parts.length === 2 ? (parts[0] ?? "") : null;
  if (parts.length > 2 || !SYMBOL_SHAPE.test(symbol) || !/[A-Z]/.test(symbol)) return { symbol: null, exchange: null };
  return { symbol, exchange: exchange && /^[A-Z0-9_]{1,16}$/.test(exchange) ? exchange : null };
}

function timeframeOf(value: string | number | null): string | null {
  if (value === null) return null;
  const text = String(value).trim();
  return /^(\d{1,4}\s?(s|m|min|h|hr|d|w|mo)?|[DWM])$/i.test(text) ? text.replace(/\s/g, "").toUpperCase() : null;
}

function timeOf(value: string | number | null): string | null {
  if (value === null) return null;
  let ms: number;
  if (typeof value === "number" || /^\d{9,14}$/.test(value)) {
    const n = Number(value);
    ms = n > 1e11 ? n : n * 1000;
  } else {
    ms = Date.parse(value);
  }
  return Number.isFinite(ms) && ms > 1e11 && ms < 4e12 ? new Date(ms).toISOString() : null;
}

/** Strategy names such as "Buy-Sell" and "TP-SL" are labels, not instructions. */
function stripLabels(text: string): string {
  return text.replace(/buy\s?[-/&]\s?sell/gi, " ").replace(/tp\s?[-/&]\s?sl/gi, " ");
}

function directionOf(text: string | null): SignalDirection | null {
  if (!text) return null;
  const words = new Set(stripLabels(text).toLowerCase().match(/[a-z]+/g) ?? []);
  const bull = words.has("buy") || words.has("long");
  const bear = words.has("sell") || words.has("short");
  if (bull && bear) return null;
  if (bull) return words.has("long") ? "long" : "buy";
  if (bear) return words.has("short") ? "short" : "sell";
  return words.has("flat") ? "flat" : null;
}

function eventOf(text: string | null): SignalEventType | null {
  if (!text) return null;
  const clean = stripLabels(text).toLowerCase();
  const words = new Set(clean.match(/[a-z]+\d?/g) ?? []);
  const takeProfit = /take\s?-?profit/.test(clean) || [...words].some((word) => /^tp\d?$/.test(word));
  const stopLoss = /stop\s?-?loss/.test(clean) || words.has("sl") || words.has("stopped");
  if (takeProfit && stopLoss) return null;
  if (takeProfit) return "take_profit";
  if (stopLoss) return "stop_loss";
  const exit = words.has("exit") || words.has("close") || words.has("closed") || words.has("flat");
  const entry = words.has("entry") || words.has("enter") || words.has("open") || words.has("opened");
  if (exit && entry) return null;
  return exit ? "exit" : entry ? "entry" : null;
}

function fromFlat(flat: Flat): ParsedSignal {
  const sym = symbolOf(pick(flat, ALIASES.symbol));
  const exchangeRaw = pick(flat, ALIASES.exchange);
  const exchange = typeof exchangeRaw === "string" && /^[A-Za-z0-9_]{1,16}$/.test(exchangeRaw) ? exchangeRaw.toUpperCase() : sym.exchange;
  const side = shortText(pick(flat, ALIASES.side));
  const comment = shortText(pick(flat, ALIASES.comment));
  const orderId = shortText(pick(flat, ALIASES.orderId), 80);
  const fields: Record<string, string | number> = {};
  const put = (key: string, value: string | number | null) => {
    if (value !== null) fields[key] = value;
  };
  put("price", positive(pick(flat, ALIASES.price)));
  put("stop", positive(pick(flat, ALIASES.stop)));
  put("take_profit", positive(pick(flat, ALIASES.takeProfit)));
  put("quantity", positive(pick(flat, ALIASES.quantity)));
  put("bar_time", timeOf(pick(flat, ALIASES.barTime)));
  put("strategy", shortText(pick(flat, ALIASES.strategy), 80));
  put("comment", comment);
  put("order_id", orderId);
  if (side) put("stated_side", side.slice(0, 40));
  return {
    symbol: sym.symbol,
    exchange,
    timeframe: timeframeOf(pick(flat, ALIASES.timeframe)),
    direction: directionOf(side),
    eventType: eventOf(side) ?? eventOf(orderId) ?? eventOf(comment),
    signalAt: timeOf(pick(flat, ALIASES.firedAt)),
    fields,
  };
}

function fromText(text: string): ParsedSignal {
  const flat: Flat = new Map();
  for (const match of text.matchAll(/([A-Za-z][A-Za-z_. ]{1,23}?)\s*[:=]\s*([^\n,;|]+)/g)) {
    const key = normKey(match[1] ?? "");
    const value = (match[2] ?? "").trim();
    if (key && value && !flat.has(key)) flat.set(key, value);
  }
  const keyed = fromFlat(flat);
  const clean = stripLabels(text);

  let symbol = keyed.symbol;
  let exchange = keyed.exchange;
  if (!symbol) {
    const prefixed = [...clean.matchAll(/\b([A-Z][A-Z0-9_]{1,15}):([A-Z0-9._!/-]{1,24})(?![A-Za-z0-9])/g)]
      .filter((m) => !FIELD_WORDS.has(m[1] ?? "") && /[A-Z]/.test(m[2] ?? ""));
    const distinct = new Set(prefixed.map((m) => `${m[1]}:${m[2]}`));
    if (distinct.size === 1) {
      const found = symbolOf([...distinct][0] ?? null);
      symbol = found.symbol;
      exchange = exchange ?? found.exchange;
    } else if (distinct.size === 0) {
      const bare = new Set(clean.match(/\b[A-Z0-9]{2,10}(?:USDT|USDC|USD|PERP|EUR)(?:\.P)?(?![A-Za-z0-9])/g) ?? []);
      if (bare.size === 1) symbol = symbolOf([...bare][0] ?? null).symbol;
    }
  }

  const fields: Record<string, string | number> = { ...keyed.fields };
  if (fields["price"] === undefined) {
    const at = clean.match(/@\s*\$?\s*([\d,]*\.?\d+)/);
    const price = positive(at?.[1] ?? null);
    if (price !== null) fields["price"] = price;
  }
  let timeframe = keyed.timeframe;
  if (!timeframe) {
    const frames = new Set((clean.match(/\b\d{1,3}\s?(?:min|m|hr|h|d|w)\b/gi) ?? []).map((frame) => frame.replace(/\s/g, "").toUpperCase()));
    if (frames.size === 1) timeframe = [...frames][0] ?? null;
  }
  return {
    symbol,
    exchange,
    timeframe,
    direction: keyed.direction ?? directionOf(clean),
    eventType: keyed.eventType ?? eventOf(clean),
    signalAt: keyed.signalAt,
    fields,
  };
}

/** `kind` is how TradingView labelled the message. JSON that is not an object is read as text. */
export function parseSignalAlert(body: string, kind: SignalBodyKind): ParsedSignal {
  if (kind === "json") {
    let json: unknown;
    try {
      json = JSON.parse(body);
    } catch {
      return EMPTY_SIGNAL;
    }
    if (typeof json === "string") return fromText(json);
    if (json === null || typeof json !== "object" || Array.isArray(json)) return EMPTY_SIGNAL;
    const flat: Flat = new Map();
    flatten(json, flat, "", 0);
    const keyed = fromFlat(flat);
    const comment = keyed.fields["comment"];
    if ((keyed.symbol && (keyed.direction || keyed.eventType)) || typeof comment !== "string") return keyed;
    // A JSON alert whose detail sits in its message text: fill only what the keys left empty.
    const text = fromText(comment);
    return {
      symbol: keyed.symbol ?? text.symbol,
      exchange: keyed.exchange ?? text.exchange,
      timeframe: keyed.timeframe ?? text.timeframe,
      direction: keyed.direction ?? text.direction,
      eventType: keyed.eventType ?? text.eventType,
      signalAt: keyed.signalAt,
      fields: { ...text.fields, ...keyed.fields },
    };
  }
  return fromText(body);
}

export type SignalParseReason = "parsed" | "fields_not_found" | "stale" | "future_dated";

/**
 * An alert is filed as accepted only when it names a symbol and a side or
 * event, and its own fire time (when it carries one) is recent. "Accepted"
 * means filed for review. No status here grants any trading authority.
 */
export function signalParseVerdict(parsed: ParsedSignal, receivedAtMs: number): { status: SignalEventStatus; reason: SignalParseReason } {
  if (!parsed.symbol || (!parsed.direction && !parsed.eventType)) return { status: "quarantined", reason: "fields_not_found" };
  if (parsed.signalAt) {
    const fired = Date.parse(parsed.signalAt);
    if (fired > receivedAtMs + 60_000) return { status: "quarantined", reason: "future_dated" };
    if (receivedAtMs - fired > SIGNAL_STALE_MS) return { status: "quarantined", reason: "stale" };
  }
  return { status: "accepted", reason: "parsed" };
}

const DETAIL_LABELS: readonly (readonly [string, string])[] = [
  ["price", "Price"],
  ["stop", "Stop"],
  ["take_profit", "Target"],
  ["quantity", "Qty"],
];

/** Stated numbers only, for display. Null when the alert carried none. */
export function signalDetailsText(fields: unknown): string | null {
  if (!fields || typeof fields !== "object") return null;
  const record = fields as Record<string, unknown>;
  const parts: string[] = [];
  for (const [key, label] of DETAIL_LABELS) {
    const value = record[key];
    if (typeof value === "number" && Number.isFinite(value)) parts.push(`${label} ${value}`);
  }
  return parts.length ? parts.join(" · ") : null;
}
