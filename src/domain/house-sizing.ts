/**
 * House-default position sizing for a Researcher packet.
 * The balanced stake and the house stop are research text. This does not
 * size a venue order and does not place one.
 */
import { HOUSE_STOP_LOSS_PCT } from "@/domain/presets";

/** The balanced house stake, in USD. Research text only. */
export const HOUSE_RESEARCH_STAKE_USD = 25;

export function housePositionSizing(input: {
  readonly price: number | null;
  readonly stop: number | null;
}): string {
  const price = input.price !== null && Number.isFinite(input.price) && input.price > 0 ? input.price : null;
  const stop = input.stop !== null && Number.isFinite(input.stop) ? input.stop : null;
  const distance =
    price !== null && stop !== null ? (Math.abs(price - stop) / price) * 100 : HOUSE_STOP_LOSS_PCT;
  const shown = Math.round(distance * 100) / 100;
  return `House default: $${HOUSE_RESEARCH_STAKE_USD} stake, stop ${shown}% (house stop ${HOUSE_STOP_LOSS_PCT}% when the setup has no stop distance). Research sizing only. This does not place an order.`;
}
