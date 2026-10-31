import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACCENT_COLOURS, ACCENT_VENUES, contrast, isAccentVenue } from "@/domain/accent";

const CREAM = "#F4F1E8";

describe("app-wide venue accent", () => {
  it("uses the venue colours the founder named", () => {
    expect(ACCENT_COLOURS.kraken.fill).toBe("#7132F5");
    expect(ACCENT_COLOURS.kraken.text).toBe("#FFFFFF");
    expect(ACCENT_COLOURS.robinhood.fill).toBe("#CCFF00");
    expect(ACCENT_COLOURS.kalshi.fill).toBe("#00DD94");
  });
  it("text on every accent fill passes AA (4.5:1)", () => {
    for (const v of ACCENT_VENUES) expect(contrast(ACCENT_COLOURS[v].fill, ACCENT_COLOURS[v].text)).toBeGreaterThanOrEqual(4.5);
  });
  it("every focus ring shows against cream paper (3:1)", () => {
    for (const v of ACCENT_VENUES) expect(contrast(ACCENT_COLOURS[v].ring, CREAM)).toBeGreaterThanOrEqual(3);
  });
  it("only the four menu venues are accepted", () => {
    expect(isAccentVenue("kraken")).toBe(true);
    expect(isAccentVenue("user-data")).toBe(true);
    expect(isAccentVenue("polymarket")).toBe(false);
  });
  it("the stylesheet carries the same values", () => {
    const css = readFileSync("src/styles.css", "utf8").toLowerCase();
    for (const v of ACCENT_VENUES) {
      const c = ACCENT_COLOURS[v];
      expect(css).toContain(`:root[data-accent="${v}"] { --accent: ${c.fill.toLowerCase()}; --accent-fg: ${c.text.toLowerCase()}; --accent-ring: ${c.ring.toLowerCase()}; }`);
    }
  });
});
