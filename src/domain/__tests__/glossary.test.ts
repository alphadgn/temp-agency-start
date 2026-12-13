import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { findTerm, parseGlossary, searchGlossary, termIn } from "../glossary";
import { SIGNALS } from "../signals";

const md = readFileSync(new URL("../../content/trading-glossary.md", import.meta.url), "utf8");
const g = parseGlossary(md);

describe("trading glossary", () => {
  it("parses the eleven categories, the signals table and the source index", () => {
    expect(g.categories).toHaveLength(11);
    expect(g.categories.at(-1)).toBe("Career tracks");
    expect(g.terms.length).toBeGreaterThan(80);
    expect(g.signals.find((s) => s.signal === "Liquidation-cascade proxy")!.formula).toContain(
      "|ret_15m|",
    );
    expect(g.signals.find((s) => s.signal === "Risk metrics")!.data).toBe("app trade log");
    expect(g.sources["kalshi-fees"]).toBe(
      "https://allium.so/blog/kalshi-fees-why-the-cost-peaks-near-50-cents/",
    );
    for (const t of g.terms)
      for (const s of t.sources) expect(g.sources[s], `${t.term} cites ${s}`).toBeDefined();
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
  it("defines career-track roles with Def and Use and no Calc", () => {
    const names = [
      "Expert track",
      "Senior Technical Analyst",
      "Senior Technical Analyst 1",
      "Senior Technical Advisor",
      "Lead Technical Analyst",
      "Principal Technical Analyst",
      "Distinguished",
      "Management track",
      "Head of Technical Analysis / Director",
      "Lead / Head of Desk",
      "Principal Trader / PM",
      "Partner",
      "Where each applies",
      "Promotion benchmark",
    ];
    for (const name of names) {
      const term = findTerm(g, name);
      expect(term?.term, name).toBe(name);
      expect(term?.category, name).toBe("Career tracks");
      expect(term?.def, name).toBeTruthy();
      expect(term?.use, name).toBeTruthy();
      expect(term?.calc, name).toBeNull();
      expect(term?.sources, name).toEqual([]);
      expect(term?.body.includes("Calc:"), name).toBe(false);
    }
    expect(findTerm(g, "Senior Technical Analyst")!.def).toContain(
      "Senior Technical Analysis Advisor & Chief of Staff Liaison",
    );
    expect(findTerm(g, "Lead Technical Analyst")!.def).toContain("promotion target");
    expect(findTerm(g, "Where each applies")!.def).toContain(
      "Both hierarchies stay relevant and separate",
    );
    const bench = findTerm(g, "Promotion benchmark")!;
    expect(bench.def).toContain("2026-12-02");
    expect(bench.def).toContain("positive count >= negative count x 1.05");
    expect(bench.def).toContain("non-accruing");
    expect(bench.def).toContain("resets");
  });
});
