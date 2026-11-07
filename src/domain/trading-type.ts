/**
 * Trading-type filter shared by the Strategy menu, strategy pages, the
 * Playbook and The Think Tank. Pure. The browser stores the selection; it is
 * not a new account column.
 *
 * Styles are how long a setup holds. Instruments are what it trades. A
 * prediction-market setup is neither options nor one of these four
 * instruments, so it shows only while every instrument is selected.
 */

export const TRADING_STYLES = ["scalping", "day", "swing"] as const;
export type TradingStyle = (typeof TRADING_STYLES)[number];

export const INSTRUMENT_TYPES = ["spot", "futures", "perpetuals", "options"] as const;
export type InstrumentType = (typeof INSTRUMENT_TYPES)[number];

export const STYLE_LABEL: Record<TradingStyle, string> = {
  scalping: "Scalping",
  day: "Day trading",
  swing: "Swing trading",
};

export const INSTRUMENT_LABEL: Record<InstrumentType, string> = {
  spot: "Spot",
  futures: "Futures",
  perpetuals: "Perpetuals",
  options: "Options",
};

export interface TradingTypeFilter {
  /** "all" shows every style. */
  readonly style: TradingStyle | "all";
  readonly instruments: readonly InstrumentType[];
}

export const DEFAULT_TRADING_TYPE_FILTER: TradingTypeFilter = {
  style: "all",
  instruments: INSTRUMENT_TYPES,
};

export interface TypeTag {
  readonly styles: readonly TradingStyle[];
  readonly instruments: readonly InstrumentType[];
}

/** House strategies, tagged from the code that actually runs them. */
const SOURCE_TAGS: Record<string, TypeTag> = {
  kraken: { styles: ["day", "swing"], instruments: ["spot"] },
  short: { styles: ["swing"], instruments: ["spot"] },
  "the-hedge-point": { styles: ["scalping"], instruments: ["spot"] },
  "the-hedge-point-flow": { styles: ["scalping"], instruments: ["spot"] },
  robinhood: { styles: ["swing"], instruments: ["spot"] },
  "kalshi-perps-crypto": { styles: ["day", "swing"], instruments: ["perpetuals"] },
  "kalshi-perps-metals": { styles: ["day", "swing"], instruments: ["perpetuals"] },
  "kalshi-perps-energy": { styles: ["day", "swing"], instruments: ["perpetuals"] },
  "kalshi-perps-indices": { styles: ["day", "swing"], instruments: ["perpetuals"] },
  "the-hedge-point-kalshi": { styles: ["scalping"], instruments: ["perpetuals"] },
  "the-hedge-point-flow-kalshi": { styles: ["scalping"], instruments: ["perpetuals"] },
};

export function sourceTypeTag(sourceId: string): TypeTag | null {
  return SOURCE_TAGS[sourceId] ?? null;
}

export function filterIsDefault(filter: TradingTypeFilter): boolean {
  return filter.style === "all" && INSTRUMENT_TYPES.every((i) => filter.instruments.includes(i));
}

function tagVisible(tag: TypeTag | null, filter: TradingTypeFilter): boolean {
  if (!tag) return filterIsDefault(filter);
  if (filter.style !== "all" && !tag.styles.includes(filter.style)) return false;
  return tag.instruments.some((i) => filter.instruments.includes(i));
}

/** Builders stay listed so a holder can still write a strategy. Untagged house strategies follow the filter. */
export function sourceVisible(
  sourceId: string,
  template: string,
  filter: TradingTypeFilter,
): boolean {
  if (template === "builder") return true;
  return tagVisible(sourceTypeTag(sourceId), filter);
}

/** Think Tank setup names: Re-entry1, Pullback2, Hedge Point1, Kalshi1. */
export function setupTypeTag(name: string): TypeTag | null {
  const n = name.trim();
  if (/^re-?entry/i.test(n)) return { styles: ["swing"], instruments: ["spot"] };
  if (/^pullback/i.test(n)) return { styles: ["day"], instruments: ["spot"] };
  if (/^hedge point/i.test(n)) return { styles: ["scalping"], instruments: ["spot"] };
  return null;
}

export function setupVisible(name: string, filter: TradingTypeFilter): boolean {
  return tagVisible(setupTypeTag(name), filter);
}

export function parseTradingTypeFilter(raw: unknown): TradingTypeFilter {
  if (!raw || typeof raw !== "object") return DEFAULT_TRADING_TYPE_FILTER;
  const o = raw as { style?: unknown; instruments?: unknown };
  const style =
    o.style === "all" ||
    (typeof o.style === "string" && (TRADING_STYLES as readonly string[]).includes(o.style))
      ? (o.style as TradingTypeFilter["style"])
      : "all";
  const rawInstruments = Array.isArray(o.instruments) ? o.instruments : null;
  const instruments = rawInstruments
    ? INSTRUMENT_TYPES.filter((i) => rawInstruments.includes(i))
    : [...INSTRUMENT_TYPES];
  return { style, instruments };
}
