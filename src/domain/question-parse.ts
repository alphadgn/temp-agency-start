import type { Question, QuestionDirection } from "./pricing";

/**
 * Read a Polymarket question into the shape the model prices.
 *
 * Three shapes are priceable:
 *  - terminal: "be above/below $X on <date>" — the price at expiry.
 *  - barrier:  "reach / dip to $X by <date>" — the path ever trading through.
 *  - corridor: "between $X and $Y" — the price at expiry, inside a band.
 *
 * Anything else — an election, a sports line, "up or down on <date>", "all
 * time high by <date>" — is returned as a failure with the reason. It is
 * never coerced into a shape the model would then price wrongly.
 */

const SYMBOLS: readonly { readonly symbol: string; readonly words: readonly string[] }[] = [
  { symbol: "BTC", words: ["bitcoin", "btc"] },
  { symbol: "ETH", words: ["ethereum", "eth"] },
  { symbol: "SOL", words: ["solana", "sol"] },
];

const ABOVE_WORDS = ["above", "greater than", "higher than", "over"];
const BELOW_WORDS = ["below", "less than", "lower than", "under"];

/** Touch wording. The verb decides the direction, never where spot sits. */
const TOUCH_UP_WORDS = ["reach", "hit", "touch", "get to", "climb to", "rise to"];
const TOUCH_DOWN_WORDS = ["dip to", "fall to", "drop to", "decline to", "sink to"];

export type ParseFailure = { readonly ok: false; readonly reason: string };
export type ParseSuccess = { readonly ok: true; readonly question: Question };
export type ParseResult = ParseSuccess | ParseFailure;

function findSymbol(text: string): string | null {
  for (const s of SYMBOLS) {
    for (const w of s.words) {
      if (new RegExp(`\\b${w}\\b`, "i").test(text)) return s.symbol;
    }
  }
  return null;
}

function findDirection(text: string): QuestionDirection | null {
  const lower = text.toLowerCase();
  const above = ABOVE_WORDS.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  const below = BELOW_WORDS.map((w) => lower.indexOf(w)).filter((i) => i >= 0);
  if (above.length === 0 && below.length === 0) return null;
  if (below.length === 0) return "above";
  if (above.length === 0) return "below";
  return Math.min(...above) < Math.min(...below) ? "above" : "below";
}

/**
 * Every dollar figure in the text, in the order written. A bare year or a
 * bare day-of-month is not a strike.
 */
function findStrikes(text: string): number[] {
  const re = /\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*([kK])?/g;
  const out: number[] = [];
  for (const m of text.matchAll(re)) {
    const raw = Number(m[1]!.replace(/,/g, ""));
    if (!Number.isFinite(raw)) continue;
    const value = m[2] ? raw * 1000 : raw;
    const dollar = /\$/.test(m[0]);
    if (!m[2] && !dollar && value < 1900) continue;
    if (value >= 1900 && value <= 2100 && !dollar && !m[2]) continue;
    if (value <= 0) continue;
    out.push(value);
  }
  return out;
}

/** The single strike a one-threshold question turns on: the largest figure. */
function findStrike(text: string): number | null {
  const all = findStrikes(text);
  if (all.length === 0) return null;
  return Math.max(...all);
}

export function parseQuestion(
  id: string,
  text: string,
  endDateIso: string | null | undefined,
): ParseResult {
  const symbol = findSymbol(text);
  if (!symbol) return { ok: false, reason: "no crypto underlying in the question text" };

  const lower = text.toLowerCase();

  if (!endDateIso) return { ok: false, reason: "market carries no end date" };
  const expiryMs = Date.parse(endDateIso);
  if (!Number.isFinite(expiryMs)) return { ok: false, reason: `unreadable end date ${endDateIso}` };
  const base = { id, text, symbol, expiryMs } as const;

  if (/\ball[- ]?time high\b|\bath\b/i.test(text)) {
    return {
      ok: false,
      reason: "an all time high question needs the record high, which is not in the feed",
    };
  }
  if (/\bup or down\b/i.test(text)) {
    return {
      ok: false,
      reason: "an up-or-down question needs the day's open, which is not in the feed",
    };
  }

  // Corridor: "between $X and $Y".
  if (/\bbetween\b/i.test(lower)) {
    const bounds = findStrikes(text);
    if (bounds.length < 2) {
      return { ok: false, reason: "a between question needs two dollar bounds, and only one read" };
    }
    const [a, b] = [bounds[0]!, bounds[1]!];
    const low = Math.min(a, b);
    const high = Math.max(a, b);
    if (!(high > low)) return { ok: false, reason: "the two bounds of the corridor are equal" };
    return { ok: true, question: { ...base, kind: "corridor", low, high } };
  }

  // Barrier: the verb decides which way the path has to travel.
  const up = TOUCH_UP_WORDS.find((w) => lower.includes(w));
  const down = TOUCH_DOWN_WORDS.find((w) => lower.includes(w));
  if (up || down) {
    const upAt = up ? lower.indexOf(up) : Number.POSITIVE_INFINITY;
    const downAt = down ? lower.indexOf(down) : Number.POSITIVE_INFINITY;
    const towards: "up" | "down" = upAt <= downAt ? "up" : "down";
    const barrier = findStrike(text);
    if (barrier === null) return { ok: false, reason: "no dollar barrier in the question text" };
    return { ok: true, question: { ...base, kind: "barrier", barrier, towards } };
  }

  const direction = findDirection(text);
  if (!direction) return { ok: false, reason: "no above/below threshold in the question text" };

  const strike = findStrike(text);
  if (strike === null) return { ok: false, reason: "no dollar strike in the question text" };

  return { ok: true, question: { ...base, kind: "terminal", strike, direction } };
}
