import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { findTerm, parseGlossary, searchGlossary, termIn } from "../glossary";
import { SIGNALS } from "../signals";

const md = readFileSync(new URL("../../content/trading-glossary.md", import.meta.url), "utf8");
const g = parseGlossary(md);

describe("trading glossary", () => {
  it("parses the ten categories, the signals table and the source index", () => {
    expect(g.categories).toHaveLength(10);
    expect(g.terms.length).toBeGreaterThan(80);
    expect(g.signals.find((s) => s.signal === "Liquidation-cascade proxy")!.formula).toContain("|ret_15m|");
    expect(g.signals.find((s) => s.signal === "Risk metrics")!.data).toBe("app trade log");
    expect(g.sources["kalshi-fees"]).toBe("https://allium.so/blog/kalshi-fees-why-the-cost-peaks-near-50-cents/");
    for (const t of g.terms) for (const s of t.sources) expect(g.sources[s], `${t.term} cites ${s}`).toBeDefined();
  });
  it("search matches names and text", () => {
    expect(searchGlossary(g, "kelly").some((t) => t.term === "Kelly criterion")).toBe(true);
    expect(searchGlossary(g, "").length).toBe(g.terms.length);
  });
  it("every signal's tooltip term exists", () => {
    for (const s of SIGNALS) if (s.term) expect(findTerm(g, s.term), s.id).toBeDefined();
  });
  it("finds the term a rule check or setting mentions", () => {
    expect(termIn(g, "RSI 28 <= 30 ✓")!.term).toBe("RSI");
    expect(termIn(g, "Stop-loss %")!.term).toBe("Take-profit / stop-loss");
    expect(termIn(g, "Distance below the hourly mean")!.term).toBe("Mean reversion");
    expect(termIn(g, "TEMP is punched in")).toBeUndefined();
  });
});
