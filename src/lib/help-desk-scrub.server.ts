import { BIP39_ENGLISH } from "./bip39-english.server.ts";

export const USER_MESSAGE_LIMIT = 2_000;
export const ASSISTANT_HISTORY_LIMIT = 4_000;
const REMOVED = "[sensitive information removed]";
const PHRASE_LENGTHS = [24, 21, 18, 15, 12];

/** Removes runs of 12/15/18/21/24 words where at least 11 in 12 are BIP-39 words. */
function scrubSeedPhrases(text: string): { text: string; removed: boolean } {
  const tokens = [...text.matchAll(/[A-Za-z]+/g)];
  const ranges: Array<[number, number]> = [];
  let i = 0;
  while (i < tokens.length) {
    let matched = 0;
    for (const len of PHRASE_LENGTHS) {
      if (i + len > tokens.length) continue;
      const run = tokens.slice(i, i + len);
      // Words must be consecutive: only whitespace between them.
      let contiguous = true;
      for (let k = 1; k < run.length && contiguous; k++) {
        const prev = run[k - 1]!, cur = run[k]!;
        const gap = text.slice(prev.index! + prev[0].length, cur.index!);
        if (!/^\s+$/.test(gap)) contiguous = false;
      }
      if (!contiguous) continue;
      const hits = run.filter((t) => BIP39_ENGLISH.has(t[0].toLowerCase())).length;
      if (hits * 12 >= len * 11) { matched = len; break; }
    }
    if (matched) {
      const first = tokens[i]!, last = tokens[i + matched - 1]!;
      ranges.push([first.index!, last.index! + last[0].length]);
      i += matched;
    } else i++;
  }
  if (!ranges.length) return { text, removed: false };
  let out = text;
  for (const [s, e] of ranges.reverse()) out = out.slice(0, s) + REMOVED + out.slice(e);
  return { text: out, removed: true };
}

export function scrub(text: string): { text: string; removed: boolean } {
  let removed = false;
  const replace = (pattern: RegExp) => {
    text = text.replace(pattern, () => { removed = true; return REMOVED; });
  };
  replace(/\b(?:0x)?[a-fA-F0-9]{64}\b/g);
  replace(/\b(?:sk|pk|api|secret|key)[-_][A-Za-z0-9_+/=-]{16,}\b/gi);
  replace(/\b(?:api[_ -]?key|secret|private[_ -]?key|password|seed phrase|recovery phrase|mnemonic)\s*[:=]\s*[^\s,;]+(?:\s+[a-z]+){0,23}/gi);
  const seed = scrubSeedPhrases(text);
  text = seed.text; removed ||= seed.removed;
  return { text, removed };
}

export type CleanInput = { id: string; role: "user" | "assistant"; parts: unknown[] };
export type CleanResult =
  | { ok: true; messages: Array<{ id: string; role: "user" | "assistant"; parts: [{ type: "text"; text: string }] }>; removed: boolean }
  | { ok: false; error: string };

/** User messages: limited to 2,000 chars and scrubbed. Assistant history: truncated, not rejected or scrubbed. */
export function cleanMessages(incoming: CleanInput[]): CleanResult {
  const messages: Extract<CleanResult, { ok: true }>["messages"] = [];
  let removed = false;
  for (const m of incoming) {
    const parts = m.parts.filter((p): p is { type: "text"; text: string } => typeof p === "object" && p !== null && "type" in p && (p as { type: unknown }).type === "text" && "text" in p && typeof (p as { text: unknown }).text === "string");
    let value = parts.map((p) => p.text).join("\n");
    if (m.role === "user") {
      if (!value || value.length > USER_MESSAGE_LIMIT) return { ok: false, error: "Each message must be 2,000 characters or less." };
      const safe = scrub(value); removed ||= safe.removed; value = safe.text;
    } else {
      if (!value) continue;
      if (value.length > ASSISTANT_HISTORY_LIMIT) value = value.slice(0, ASSISTANT_HISTORY_LIMIT) + "…";
    }
    messages.push({ id: m.id, role: m.role, parts: [{ type: "text", text: value }] });
  }
  return { ok: true, messages, removed };
}
