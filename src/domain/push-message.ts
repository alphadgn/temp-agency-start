/**
 * The text of a fill notification. Pure: the server gathers the numbers,
 * this says them the same way every time.
 *
 * "TEMP #25 bought 0.0024 ETH at $2,404.55 on Kraken. Stop-loss $2,284.32 · Take-profit $2,476.69"
 */

export interface PushMessage {
  readonly title: string;
  readonly body: string;
  /** Where tapping the notification goes. */
  readonly url: string;
  /** Same tag = the phone replaces rather than stacks. One per trade id. */
  readonly tag: string;
}

export function pushUsd(n: number): string {
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: n >= 1 ? 2 : 6 })}`;
}

export function pushQty(n: number): string {
  if (n >= 1) return n.toLocaleString("en-US", { maximumFractionDigits: 4 });
  return Number(n.toPrecision(2)).toLocaleString("en-US", { maximumFractionDigits: 12 });
}

export type ExitReason = "stop" | "target" | "trim" | "topping_tail" | "max_hold" | "rsi_overbought" | "stop-loss" | "revalidation" | null;

const REASON_TEXT: Record<string, string> = {
  stop: "stop-loss",
  "stop-loss": "stop-loss",
  target: "take-profit",
  trim: "trim into strength",
  topping_tail: "topping tail",
  max_hold: "maximum hold",
  rsi_overbought: "RSI overbought, in profit",
  revalidation: "fill recheck failed",
};

export function fillPushMessage(f: {
  readonly tempId: number;
  readonly side: "buy" | "sell";
  readonly size: number;
  readonly base: string;
  readonly price: number;
  readonly venueName: string;
  readonly tradeId: string;
  readonly stop?: number | null;
  readonly target?: number | null;
  readonly reason?: ExitReason;
  readonly realisedUsd?: number | null;
}): PushMessage {
  if (f.side === "buy") {
    const levels = [
      f.stop != null && f.stop > 0 ? `Stop-loss ${pushUsd(f.stop)}` : null,
      f.target != null && f.target > 0 ? `Take-profit ${pushUsd(f.target)}` : null,
    ].filter((x): x is string => x !== null);
    return {
      title: "Buy filled",
      body: `TEMP #${f.tempId} bought ${pushQty(f.size)} ${f.base} at ${pushUsd(f.price)} on ${f.venueName}.${levels.length > 0 ? ` ${levels.join(" · ")}` : ""}`,
      url: "/dashboard",
      tag: `fill-${f.tradeId}`,
    };
  }
  const why = f.reason ? REASON_TEXT[f.reason] ?? null : null;
  const realised =
    f.realisedUsd != null && Number.isFinite(f.realisedUsd)
      ? ` Realised ${f.realisedUsd >= 0 ? "+" : "-"}${pushUsd(Math.abs(f.realisedUsd))}.`
      : "";
  return {
    title: why ? `${why[0]!.toUpperCase()}${why.slice(1)} filled` : "Sell filled",
    body: `TEMP #${f.tempId} sold ${pushQty(f.size)} ${f.base} at ${pushUsd(f.price)} on ${f.venueName}${why ? ` (${why})` : ""}.${realised}`,
    url: "/dashboard",
    tag: `fill-${f.tradeId}`,
  };
}
