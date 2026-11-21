/**
 * Pre-trade quality gates shared by paper and live entries. Pure: no I/O.
 *
 * A failure skips the entry and says why. The stake is never resized to fit.
 * These checks do not place an order, arm a strategy, or change a live stop.
 */
import { assetOf } from "./rule-check";
import { symbolCapUsd } from "./desk-run";
import { assess, type Bar } from "./market-conditions";

export type EntryDirection = "long" | "short";
export type Trend4h = "up" | "down" | "flat" | "unknown";

/** One open or resting lot already on the holder's book. */
export interface HeldLot {
  readonly holderId: string;
  readonly family: string;
  readonly asset: string;
  readonly direction: EntryDirection;
  readonly exposureUsd: number;
}

export interface EntryQualityInput {
  readonly holderId: string;
  readonly family: string;
  readonly asset: string;
  readonly direction: EntryDirection;
  /** Long-only setups cannot open a new long while the 4h trend is down. */
  readonly longOnly: boolean;
  /** Existing 4h EMA20/EMA50 trend from `assess`. Null = not read, so it does not block. */
  readonly trend4h: Trend4h | null;
  readonly held: readonly HeldLot[];
  readonly stakeUsd: number;
  /** Blank uses one trade's stake, the same rule as `symbolCapUsd`. */
  readonly maxSymbolExposureUsd: number | null;
  /**
   * Holder cash that can pay for this stake. Null means this caller has no
   * cash figure (a paper desk that never reads a key): the cash gate is skipped
   * there. A known number that is below the stake blocks.
   */
  readonly availableCashUsd: number | null;
  /** Live entries fail closed when cash was not read. Paper desks that never read a key leave this false. */
  readonly cashRequired?: boolean;
}

const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Hedge Point3 and Hedge Point4 are one family. Names and stored kinds both map here. */
export function strategyFamilyOf(kindOrName: string): string {
  const s = kindOrName.trim().toLowerCase();
  if (s.startsWith("hedge")) return "hedge";
  if (s.startsWith("pullback") || s.startsWith("perfect pullback")) return "pullback";
  if (s.startsWith("short")) return "short";
  if (s.startsWith("re-entry") || s.startsWith("reentry")) return "reentry";
  return s || "reentry";
}

/** The stored 4h assessment: EMA20 vs EMA50, with price on the same side, from `assess`. */
export function trend4hFromBars(bars: readonly { h: number; l: number; c: number; v: number }[]): Trend4h {
  const shaped: Bar[] = bars.map((b) => ({ high: b.h, low: b.l, close: b.c, volume: b.v }));
  return assess(shaped).indicators.trend;
}

function sameCoin(a: string, b: string): boolean {
  return assetOf(a) === assetOf(b);
}

/** Arming copy of the cash gate. Unknown cash fails closed. */
export function armCashBlock(stakeUsd: number, availableCashUsd: number | null): string | null {
  if (availableCashUsd === null || !Number.isFinite(availableCashUsd)) {
    return "Available cash could not be read, so this setup cannot arm.";
  }
  const block = entryQualityBlock({
    holderId: "arm",
    family: "reentry",
    asset: "BTC",
    direction: "long",
    longOnly: false,
    trend4h: null,
    held: [],
    stakeUsd,
    maxSymbolExposureUsd: stakeUsd,
    availableCashUsd,
  });
  return block ? `${block} This setup cannot arm.` : null;
}

function inScope(lot: HeldLot, input: Pick<EntryQualityInput, "holderId" | "family">): boolean {
  return lot.holderId === input.holderId || lot.family === input.family;
}

/**
 * Why this entry must be skipped, or null when it may continue to the
 * existing checks. Order: cash, same coin and direction, per-coin cap, 4h trend.
 */
export function entryQualityBlock(input: EntryQualityInput): string | null {
  if (!(input.stakeUsd > 0) || !Number.isFinite(input.stakeUsd)) {
    return "Stake must be above $0.";
  }
  if (input.availableCashUsd === null || !Number.isFinite(input.availableCashUsd)) {
    if (input.cashRequired) return "Available cash could not be read, so this entry is blocked.";
  } else if (input.stakeUsd > input.availableCashUsd + 1e-9) {
    return `Stake ${money(input.stakeUsd)} is more than available cash ${money(input.availableCashUsd)}.`;
  }
  const asset = assetOf(input.asset);
  const sameDirection = input.held.some(
    (lot) =>
      inScope(lot, input) &&
      sameCoin(lot.asset, asset) &&
      lot.direction === input.direction &&
      lot.exposureUsd > 0,
  );
  if (sameDirection) {
    return `A ${input.direction} in ${asset} is already open for this holder or strategy family.`;
  }
  const cap = symbolCapUsd({ max_symbol_exposure_usd: input.maxSymbolExposureUsd, max_stake_usd: input.stakeUsd });
  const openUsd = input.held
    .filter((lot) => inScope(lot, input) && sameCoin(lot.asset, asset))
    .reduce((sum, lot) => sum + Math.max(0, lot.exposureUsd), 0);
  if (openUsd + input.stakeUsd > cap + 1e-9) {
    return `${asset} exposure ${money(openUsd + input.stakeUsd)} would pass the ${money(cap)} per-coin cap.`;
  }
  if (input.direction === "long" && input.longOnly && input.trend4h === "down") {
    return "The 4-hour trend is down (EMA20 below EMA50), so a new long is blocked.";
  }
  return null;
}
