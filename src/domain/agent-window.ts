/**
 * The one rule for every list of TEMPs or agents: a window frames at most this
 * many at a time and the rest scroll inside it, so a long roster never
 * stretches the page.
 */
export const AGENTS_PER_WINDOW = 10;

export function windowScrolls(count: number): boolean {
  return count > AGENTS_PER_WINDOW;
}

/** Reads "1743", "#1743" or "0025" as a TEMP number that must be in this list. */
export function parseJump(text: string, ids: readonly number[]): { ok: true; id: number } | { ok: false; reason: string } {
  const cleaned = text.trim().replace(/^#/, "");
  if (!/^\d{1,6}$/.test(cleaned)) return { ok: false, reason: "Type a TEMP number, for example 1743." };
  const id = Number(cleaned);
  if (!ids.includes(id)) return { ok: false, reason: `TEMP #${id} is not in this list.` };
  return { ok: true, id };
}
