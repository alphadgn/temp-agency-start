import { LIVE_ROUTE_ACTIVE } from "@/domain/live-route";

/** User-facing sentence while live routes are on. Call sites keep their own off-state sentence. */
export const LIVE_TRADING_ACTIVE_COPY = "Live trading is active under the go-live gates.";

export function liveTradingStatusCopy(inactive: string, active: boolean = LIVE_ROUTE_ACTIVE): string {
  return active ? LIVE_TRADING_ACTIVE_COPY : inactive;
}
