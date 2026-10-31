/**
 * The app-wide accent follows the venue the holder last selected in the
 * Strategy menu. It colours UI highlights only (active tabs and buttons,
 * selected chips, LIVE badges, focus rings); a line for a specific venue in a
 * multi-venue chart keeps its own venue colour. Pure.
 */

export type AccentVenue = "kraken" | "robinhood" | "kalshi" | "user-data";

export const ACCENT_VENUES: readonly AccentVenue[] = ["kraken", "robinhood", "kalshi", "user-data"];

export function isAccentVenue(v: unknown): v is AccentVenue {
  return typeof v === "string" && (ACCENT_VENUES as readonly string[]).includes(v);
}

/** Fill, text on the fill, and the focus ring (which must show against cream paper). */
export const ACCENT_COLOURS: Record<AccentVenue, { fill: string; text: string; ring: string }> = {
  kraken: { fill: "#7132F5", text: "#FFFFFF", ring: "#7132F5" },
  robinhood: { fill: "#CCFF00", text: "#111111", ring: "#111111" },
  kalshi: { fill: "#00DD94", text: "#014737", ring: "#014737" },
  "user-data": { fill: "#5D6470", text: "#FFFFFF", ring: "#5D6470" },
};

/** WCAG relative luminance of a #rrggbb colour. */
export function luminance(hex: string): number {
  const n = hex.replace("#", "");
  const ch = [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * ch[0]! + 0.7152 * ch[1]! + 0.0722 * ch[2]!;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
