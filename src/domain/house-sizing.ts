/**
 * House-default position size for a scan packet. The number is the house
 * stake. It is a research figure. It does not size or place an order.
 */
import { REAL_STAKE_USD } from "@/domain/paper-tournament";

export const HOUSE_STAKE_USD = REAL_STAKE_USD;

export function housePositionSizing(): string {
  return `House default stake $${HOUSE_STAKE_USD}. One unit at that stake. Printed from the house sizing source. This does not place an order.`;
}
