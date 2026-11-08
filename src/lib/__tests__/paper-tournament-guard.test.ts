import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The paper tournament can never reach a venue order API, a key, or the trading state. */
describe("paper tournament guard", () => {
  for (const file of ["../paper-tournament.server.ts", "../paper-market.server.ts", "../suggestion-history.server.ts", "../suggestion-research.server.ts", "../review-opportunity.server.ts"]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    const imports = src.split("\n").filter((l) => /^\s*import|import\(/.test(l));
    it.each([
      "kraken.server",
      "kraken-credentials",
      "kalshi-api",
      "kalshi-credentials",
      "credentials.server",
      "clob.server",
      "robinhood",
      "trading-crypto",
      "approval.functions",
      "trading-state",
      "fee-tier.server",
    ])(`${file} does not import %s`, (mod) => {
      expect(imports.some((l) => l.includes(mod))).toBe(false);
    });
    it(`${file} never names an order call or a private endpoint`, () => {
      for (const name of ["placeSpotOrder", "privatePost", "postOrder", "createOrder", "loadKraken", "/private/", "AddOrder", "portfolio/orders"]) {
        expect(src.includes(name)).toBe(false);
      }
    });
  }
});
