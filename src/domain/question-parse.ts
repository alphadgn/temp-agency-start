import type { Question, QuestionDirection } from "./pricing";

/**
 * Read a Polymarket threshold question into the shape the model prices.
 *
 * Only a question with a symbol, a strike, a direction and an expiry can be
 * priced. Anything else — an election, a sports line, a "which of these"
 * question — is returned as a failure with the reason. It is never coerced
 * into a shape the model would then price wrongly.
 */

const SYMBOLS: readonly { readonly symbol: string; readonly words: readonly string[] }[] = [
  { symbol: "BTC", words: ["bitcoin", "btc"] },
  { symbol: "ETH", words: ["ethereum", "eth"] },
  { symbol: "SOL", words: ["solana", "sol"] },
];

const ABOVE_WORDS = ["above", "greater than", "higher than", "exceed", "over", "reach", "hit"];
const BELOW_WORDS = ["below", "less than", "lower than", "under", "dip to", "fall to"];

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

/** The dollar figure the question turns on. "$92,500" or "92.5k" or "$180". */
function findStrike(text: string): number | null {
  const re = /\$?\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*([kK])?/g;
  let best: number | null = null;
  for (const m of text.matchAll(re)) {
    const raw = Number(m[1]!.replace(/,/g, ""));
    if (!Number.isFinite(raw)) continue;
    const value = m[2] ? raw * 1000 : raw;
    // A bare year or day-of-month is not a strike.
    if (!m[2] && !/\$/.test(m[0]) && value < 1900) continue;
    if (value >= 1900 && value <= 2100 && !/\$/.test(m[0]) && !m[2]) continue;
    if (value <= 0) continue;
    if (best === null || value > best) best = value;
  }
  return best;
}

export function parseQuestion(
  id: string,
  text: string,
  endDateIso: string | null | undefined,
): ParseResult {
  const symbol = findSymbol(text);
  if (!symbol) return { ok: false, reason: "no crypto underlying in the question text" };

  const direction = findDirection(text);
  if (!direction) return { ok: false, reason: "no above/below threshold in the question text" };

  const strike = findStrike(text);
  if (strike === null) return { ok: false, reason: "no dollar strike in the question text" };

  if (!endDateIso) return { ok: false, reason: "market carries no end date" };
  const expiryMs = Date.parse(endDateIso);
  if (!Number.isFinite(expiryMs)) return { ok: false, reason: `unreadable end date ${endDateIso}` };

  return { ok: true, question: { id, text, symbol, strike, direction, expiryMs } };
}
