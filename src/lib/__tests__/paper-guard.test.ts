import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** A paper order path can never reach a venue order API or a key. */
describe("paper guard", () => {
  const src = readFileSync(new URL("../paper.server.ts", import.meta.url), "utf8");
  const imports = src.split("\n").filter((l) => l.startsWith("import"));
  it.each([
    "kraken.server",
    "kraken-credentials",
    "credentials.server",
    "clob.server",
    "robinhood.server",
    "trading-crypto",
    "approval.functions",
  ])("does not import %s", (mod) => {
    expect(imports.some((l) => l.includes(mod))).toBe(false);
  });
  it("never names an order call", () => {
    for (const name of ["placeSpotOrder", "privatePost", "postOrder", "createOrder", "loadKraken"]) {
      expect(src.includes(name)).toBe(false);
    }
  });
});
