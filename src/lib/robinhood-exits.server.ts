import { notConfigured, type VenueExitAdapter } from "@/domain/venue";

/**
 * Robinhood's exit-engine methods: the same shape as Kraken's, and every one
 * refuses until it is configured. Robinhood never trades a Pullback entry or
 * exit before then.
 *
 * ROBINHOOD-CONFIG: candles. The Crypto Trading API has no public OHLC
 * endpoint; set the source here (e.g. an operator worker URL) when one exists.
 * ROBINHOOD-CONFIG: stop orders. Confirm the API's stop-loss order type and
 * map it in placeStop.
 * ROBINHOOD-CONFIG: sells. Wire placeSell to robinhood-api.server.ts once
 * sells are permitted for app-opened positions there.
 */
const REASON = "Robinhood is not configured yet for the Perfect Pullback strategy, so nothing was traded";

export const robinhoodExits: VenueExitAdapter = {
  async ohlc() {
    return notConfigured(REASON);
  },
  async placeSell() {
    return notConfigured(REASON);
  },
  async placeStop() {
    return notConfigured(REASON);
  },
  async cancelOrder() {
    return notConfigured(REASON);
  },
  async openOrders() {
    return notConfigured(REASON);
  },
};
