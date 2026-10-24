/**
 * Parses the trading glossary (src/content/trading-glossary.md) into terms,
 * categories and sources. Pure: the caller passes the markdown text, so the
 * file stays the single source and is never rewritten.
 */

export interface GlossaryTerm {
  readonly term: string;
  readonly category: string;
  /** The entry text after the em dash, as written. */
  readonly body: string;
  readonly def: string | null;
  readonly use: string | null;
  readonly calc: string | null;
  /** Source keys, e.g. "fid-rsi". */
  readonly sources: readonly string[];
}

export interface Glossary {
  readonly terms: readonly GlossaryTerm[];
  readonly categories: readonly string[];
  readonly sources: Readonly<Record<string, string>>;
  readonly signals: readonly { signal: string; formula: string; data: string }[];
}

function field(body: string, name: string, next: readonly string[]): string | null {
  const i = body.indexOf(`${name}:`);
  if (i < 0) return null;
  let end = body.length;
  for (const n of next) {
    const j = body.indexOf(` ${n}:`, i + name.length + 1);
    if (j >= 0 && j < end) end = j;
  }
  return body.slice(i + name.length + 1, end).trim() || null;
}

export function parseGlossary(md: string): Glossary {
  const terms: GlossaryTerm[] = [];
  const categories: string[] = [];
  const sources: Record<string, string> = {};
  const signals: { signal: string; formula: string; data: string }[] = [];
  let category = "";
  let inSignals = false;
  for (const raw of md.split("\n")) {
    const line = raw.trim();
    const h = /^## (?:\d+\.\s*)?(.+)$/.exec(line);
    if (h) {
      category = h[1]!.trim();
      inSignals = category.startsWith("Signals");
      if (!inSignals && category !== "Source index") categories.push(category);
      continue;
    }
    if (inSignals && line.startsWith("|") && !line.startsWith("|---") && !line.startsWith("| Signal")) {
      // The formula column can itself contain "|" (absolute values); signal is first, data last.
      const cells = line.slice(1, -1).split("|").map((c) => c.trim());
      if (cells.length >= 3) signals.push({ signal: cells[0]!, formula: cells.slice(1, -1).join("|"), data: cells.at(-1)! });
      continue;
    }
    if (category === "Source index") {
      for (const m of line.matchAll(/\[([a-z0-9-]+)\]\s+(https?:\/\/\S+)/g)) sources[m[1]!] = m[2]!;
      continue;
    }
    const e = /^\*\*(.+?)\*\* — (.*)$/.exec(line);
    if (!e || !category) continue;
    const body = e[2]!;
    const srcText = /Src: (.*)$/.exec(body)?.[1] ?? "";
    terms.push({
      term: e[1]!,
      category,
      body,
      def: field(body, "Def", ["Use", "Calc", "Src"]),
      use: field(body, "Use", ["Calc", "Src"]),
      calc: field(body, "Calc", ["Src"]),
      sources: [...srcText.matchAll(/\[([a-z0-9-]+)\]/g)].map((m) => m[1]!),
    });
  }
  return { terms, categories, sources, signals };
}

/** Case-insensitive search over term names and bodies. */
export function searchGlossary(g: Glossary, query: string): GlossaryTerm[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...g.terms];
  return g.terms.filter((t) => t.term.toLowerCase().includes(q) || t.body.toLowerCase().includes(q));
}

/** The term entry for a name, matching exactly first, then by a case-insensitive prefix. */
export function findTerm(g: Glossary, name: string): GlossaryTerm | undefined {
  const n = name.toLowerCase();
  return g.terms.find((t) => t.term.toLowerCase() === n) ?? g.terms.find((t) => t.term.toLowerCase().startsWith(n));
}

/** Short tooltip text: the definition, or the whole entry minus sources when there is no "Def:". */
export function tooltipText(t: GlossaryTerm): string {
  return t.def ?? t.body.replace(/\s*Src: .*$/, "").trim();
}
