/**
 * House-default position sizing for the scan packet. The number is the
 * balanced house preset stake. It is not a holder stake and it is not an order.
 */
import { presetStakeUsd } from "@/domain/presets";

export const HOUSE_SIZING_PRESET = "balanced" as const;

export function houseStakeUsd(): number {
  return presetStakeUsd(HOUSE_SIZING_PRESET);
}

/** Text the scan packet stores. The stake is the house preset, with its source named. */
export function housePositionSizing(observedAt: string): string {
  const stake = houseStakeUsd();
  return `House default sizing (${HOUSE_SIZING_PRESET} preset): stake ${stake} USD. Source: house preset stake. Timestamp: ${observedAt}. This sizes the scan packet. It does not place an order.`;
}
