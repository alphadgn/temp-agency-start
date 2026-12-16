/**
 * Researcher verdict for a stock or ETF setup. The same merit rules the
 * crypto scan fails on: no target, price already through a level, a stop
 * inside the noise, no confluence. The crypto-only evidence groups
 * (derivatives, on-chain, order-book depth) are not read for stocks and are
 * never claimed. A PASS is a recommendation, not an order.
 */
import { atr, confluence } from "@/domain/market-confluence";
import type { Bar } from "@/domain/market-conditions";
import { STOP_NOISE_ATR_MULTIPLE } from "@/domain/researcher-standard";
import type { ScanChecklist } from "@/domain/scan-checklist";

export interface EquityVerdict {
  readonly verdict: "pass" | "fail" | null;
  readonly failReasons: readonly string[];
}

export function judgeEquitySetup(checklist: ScanChecklist, bars4h: readonly Bar[]): EquityVerdict {
  if (!checklist.setup || (checklist.lean !== "long" && checklist.lean !== "short")) {
    return { verdict: null, failReasons: [] };
  }
  const reasons: string[] = [];
  const price = checklist.price;
  const stop = checklist.invalidation;
  const target = checklist.target;
  const long = checklist.lean === "long";
  if (price === null) reasons.push("verified price was not available");
  if (stop === null) reasons.push("stop was not available");
  if (target === null) reasons.push("no target");
  if (!checklist.entryIdea) reasons.push("entry was not available");
  if (price !== null && stop !== null) {
    if (long ? price <= stop : price >= stop) reasons.push("price already through the level");
    else {
      const noise = atr(bars4h, 14);
      if (noise === null) reasons.push("ATR was not available, so the stop was not compared with the noise");
      else if (Math.abs(price - stop) < noise * STOP_NOISE_ATR_MULTIPLE) reasons.push("stop inside the noise");
    }
  }
  if (price !== null && target !== null && (long ? price >= target : price <= target)) {
    reasons.push("price already through the level");
  }
  const read = confluence(bars4h);
  if (read.score === 0 || read.direction === "neutral") reasons.push("no confluence");
  const failReasons = [...new Set(reasons)];
  return failReasons.length ? { verdict: "fail", failReasons } : { verdict: "pass", failReasons: [] };
}
