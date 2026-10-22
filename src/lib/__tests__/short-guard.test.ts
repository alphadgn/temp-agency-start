import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The paper short path can never reach a venue order API or a key. */
describe("short guard", () => {
  const src = readFileSync(new URL("../short-desk.server.ts", import.meta.url), "utf8");
  it.each(["kraken.server", "kraken-credentials", "credentials.server", "robinhood", "approval.functions", "kraken-exits"])("does not import %s", (mod) => {
    expect(src.includes(`@/lib/${mod}`)).toBe(false);
  });
  it("opens shorts only through the paper module", () => {
    expect(src).toContain("simulatePaperShortOpen");
    expect(src).toContain('mode: "paper"');
    expect(src).not.toContain('mode: "live"');
  });
});
