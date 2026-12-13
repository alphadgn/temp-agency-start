import { EntryCheckRefused } from "@/lib/order-decision.server";
import { isHaltedWrite, isTradingHalted } from "@/domain/kill-switch";
import type { RhOrder } from "@/domain/robinhood";
import type { RobinhoodKey } from "@/lib/robinhood-api.server";

/**
 * The last step of a Robinhood decision, after confirmCore has run every gate
 * (trading state, caps, funds, price re-check). Dependencies are passed in so
 * the path can be tested with a mocked Robinhood client; production wiring is
 * in approval.functions.ts. Buy-only limit GTC; the proposal id is the
 * client_order_id, so a retry is never a second order.
 */

export interface RhExecProposal {
  readonly id: string;
  readonly user_id: string;
  readonly temp_id: number;
  readonly symbol: string | null;
  readonly pair: string | null;
  readonly size: number | null;
  readonly limit_cents: number;
}

export interface RhExecDeps {
  loadAccount(userId: string): Promise<{ key: RobinhoodKey | null; allowlist: readonly string[] | null } | null>;
  placeLimitBuy(
    key: RobinhoodKey,
    req: { clientOrderId: string; symbol: string; quantity: number; limitPrice: number },
    beforeSend: () => Promise<void>,
  ): Promise<RhOrder>;
  /** Kill switch, re-read immediately before the order request leaves. */
  beforeSend: () => Promise<void>;
  /** Cancel an order Robinhood accepted after the switch flipped (database guard refused "placed"). */
  cancelOrder?: (key: RobinhoodKey, orderId: string) => Promise<void>;
  captureFills(args: { userId: string; tempId: number; orderId: string }): Promise<unknown>;
  markPlaced(proposalId: string, orderId: string): Promise<void>;
  markUnknown(proposalId: string, detail: string): Promise<void>;
  record(type: "placing" | "placed" | "unknown", detail: string): Promise<void>;
}

export type RhExecResult =
  | { kind: "stopped"; headline: string; detail: string }
  | { kind: "halted"; headline: string; detail: string; orderId: string | null }
  | { kind: "placed"; orderId: string; detail: string }
  | { kind: "unknown"; detail: string };

export async function executeRobinhoodProposal(p: RhExecProposal, deps: RhExecDeps): Promise<RhExecResult> {
  const account = await deps.loadAccount(p.user_id);
  if (!account || !account.key) {
    return { kind: "stopped", headline: "Approved, but Robinhood is not connected", detail: "No Robinhood key is stored on this account, so no order was sent." };
  }
  const symbol = (p.symbol ?? p.pair ?? "").toUpperCase();
  if (!symbol || !p.size) {
    return { kind: "stopped", headline: "Approved, but this proposal has no symbol to trade", detail: "The symbol or the quantity is missing, so no order was sent." };
  }
  if (account.allowlist !== null && !account.allowlist.map((s) => s.toUpperCase()).includes(symbol)) {
    return { kind: "stopped", headline: "Approved, but the symbol is not permitted", detail: `${symbol} is not on your Robinhood allowlist, so no order was sent.` };
  }
  const limit = p.limit_cents / 100;
  await deps.record("placing", `sending BUY ${p.size} ${symbol} at ${limit.toFixed(2)} to Robinhood`);
  try {
    const order = await deps.placeLimitBuy(account.key, { clientOrderId: p.id, symbol, quantity: p.size, limitPrice: limit }, deps.beforeSend);
    try {
      await deps.markPlaced(p.id, order.id);
    } catch (err) {
      if (!isHaltedWrite(err instanceof Error ? err : null)) throw err;
      // The switch flipped while the request was in flight: cancel what Robinhood accepted.
      let cancelled = false;
      try {
        if (deps.cancelOrder) {
          await deps.cancelOrder(account.key, order.id);
          cancelled = true;
        }
      } catch {
        cancelled = false;
      }
      return {
        kind: "halted",
        headline: "Trading was stopped while the order was in flight",
        detail: cancelled
          ? `Robinhood accepted order ${order.id} as the switch flipped; it was cancelled at once.`
          : `Robinhood accepted order ${order.id} as the switch flipped and the cancel did not confirm: check open orders on Robinhood.`,
        orderId: order.id,
      };
    }
    const detail = `order ${order.id} accepted by Robinhood: BUY ${p.size} ${symbol} at ${limit.toFixed(2)}`;
    await deps.record("placed", detail);
    try {
      await deps.captureFills({ userId: p.user_id, tempId: p.temp_id, orderId: order.id });
    } catch {
      // The per-minute reconciliation reads the order again.
    }
    return { kind: "placed", orderId: order.id, detail };
  } catch (err) {
    if (err instanceof EntryCheckRefused) return { kind: "stopped", headline: "Final order check refused", detail: err.message };
    if (isTradingHalted(err)) {
      return { kind: "stopped", headline: "Approved, but trading was paused", detail: "Trading was paused or stopped before the order left, so no order was sent to Robinhood." };
    }
    const detail = err instanceof Error ? err.message : "the request to Robinhood did not complete";
    await deps.markUnknown(p.id, detail);
    await deps.record("unknown", detail);
    return { kind: "unknown", detail };
  }
}
