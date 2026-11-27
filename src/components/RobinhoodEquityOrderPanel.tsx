import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ConfirmDialog";
import { MoneyMode } from "@/components/MoneyMode";
import {
  cancelRobinhoodMcpEquityOrderFn,
  robinhoodMcpEquityOrders,
  robinhoodMcpEquityQuote,
  robinhoodMcpEquityReadiness,
  submitRobinhoodMcpEquityOrder,
} from "@/lib/robinhood-mcp.functions";

const SYMBOL_RE = /^[A-Z]{1,5}(\.[A-Z])?$/;

export function RobinhoodEquityOrderPanel({ accountLabel }: { accountLabel: string | null }) {
  const qc = useQueryClient();
  const readReady = useServerFn(robinhoodMcpEquityReadiness);
  const readOrders = useServerFn(robinhoodMcpEquityOrders);
  const fetchQuote = useServerFn(robinhoodMcpEquityQuote);
  const submitOrder = useServerFn(submitRobinhoodMcpEquityOrder);
  const cancelOrder = useServerFn(cancelRobinhoodMcpEquityOrderFn);

  const readyQ = useQuery({ queryKey: ["robinhood-mcp-equity-readiness"], queryFn: () => readReady() });
  const ordersQ = useQuery({ queryKey: ["robinhood-mcp-equity-orders"], queryFn: () => readOrders() });

  const [symbol, setSymbol] = useState("");
  const [qty, setQty] = useState("");
  const [limitPrice, setLimitPrice] = useState("");
  const [tif, setTif] = useState<"gfd" | "gtc">("gfd");
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [askConfirm, confirmNode] = useConfirm();

  const cleanSymbol = symbol.trim().toUpperCase();
  const qtyNum = Number(qty);
  const priceNum = Number(limitPrice);
  const validSymbol = SYMBOL_RE.test(cleanSymbol);
  const validOrder = validSymbol && Number.isFinite(qtyNum) && qtyNum > 0 && Number.isFinite(priceNum) && priceNum > 0;
  const estNotional = validOrder ? qtyNum * priceNum : null;

  const quoteM = useMutation({
    mutationFn: () => fetchQuote({ data: { symbol: cleanSymbol } }),
  });
  const submitM = useMutation({
    mutationFn: () =>
      submitOrder({
        data: { symbol: cleanSymbol, side, orderType: "limit", quantity: qtyNum, limitPrice: priceNum, timeInForce: tif },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["robinhood-mcp-equity-orders"] }),
  });
  const cancelM = useMutation({
    mutationFn: (id: string) => cancelOrder({ data: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["robinhood-mcp-equity-orders"] }),
  });

  const r = readyQ.data;
  const blockers = r?.blockers ?? [];
  const canSubmit = !readyQ.isPending && !readyQ.isError && blockers.length === 0 && validOrder && !submitM.isPending;

  async function handleSubmit() {
    if (!canSubmit || estNotional === null) return;
    const yes = await askConfirm({
      title: `Submit live equity order: ${side.toUpperCase()} ${qtyNum} ${cleanSymbol}?`,
      lines: [
        `Limit ${side} $${priceNum.toFixed(2)} (${tif.toUpperCase()}), estimated cost $${estNotional.toFixed(2)}.`,
        `Account: ${accountLabel ?? "Dedicated Robinhood Agentic account"} (real funds).`,
        "Robinhood's order-review tool runs first behind all safety gates. Pending human approval is not a fill or an error.",
      ],
      confirmLabel: "Review and submit",
    });
    if (yes) submitM.mutate();
  }

  return (
    <div className="mt-3 border-t-2 border-foreground pt-3" aria-label="Robinhood Agentic live equity order">
      {confirmNode}
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-sm font-bold">Robinhood Agentic Equity Order (MCP)</h4>
        <MoneyMode mode={r?.liveEnabled ? "live" : "paper"} />
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Limit orders in your dedicated Robinhood Agentic account. Buy opens and sell closes. Every order checks the 15-Step Safety Gate, runs Robinhood's advertised order-review tool, re-checks the kill switch, and then submits.
      </p>

      {readyQ.isPending ? (
        <p className="mt-2 font-mono text-xs">Checking equity execution readiness...</p>
      ) : readyQ.isError ? (
        <p role="alert" className="mt-2 font-mono text-xs text-destructive">Readiness status unavailable. Equity execution is blocked.</p>
      ) : (
        <div className="mt-2 space-y-1 font-mono text-xs">
          <p>
            Tools: review {r?.hasOrderReview ? "matched" : "unmatched"} · place {r?.hasOrderPlace ? "matched" : "unmatched"} · quote {r?.hasEquityQuote ? "matched" : "unmatched"} · cancel {r?.hasOrderCancel ? "matched" : "unmatched"}
          </p>
          {blockers.length > 0 && (
            <div role="alert" className="border-2 border-destructive p-2 text-xs">
              <div className="font-bold">Execution blocked until cleared:</div>
              {blockers.map((b) => <div key={b}>{b}</div>)}
            </div>
          )}
        </div>
      )}

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        <label className="block text-xs">
          Side
          <select aria-label="Order side" value={side} onChange={(e) => setSide(e.target.value === "sell" ? "sell" : "buy")} className="mt-1 block min-h-11 w-full border-2 border-foreground bg-background px-2 py-1">
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
          </select>
        </label>
        <label className="block text-xs">
          Ticker
          <input aria-label="Equity ticker" value={symbol} maxLength={7} placeholder="AAPL" onChange={(e) => { setSymbol(e.target.value.toUpperCase()); quoteM.reset(); }} className="mt-1 block w-full border-2 border-foreground bg-background px-2 py-1 uppercase" />
        </label>
        <label className="block text-xs">
          Quantity (shares)
          <input aria-label="Equity quantity" type="number" min="0" step="any" value={qty} placeholder="1" onChange={(e) => setQty(e.target.value)} className="mt-1 block w-full border-2 border-foreground bg-background px-2 py-1" />
        </label>
        <label className="block text-xs">
          Limit price (USD)
          <input aria-label="Equity limit price" type="number" min="0" step="0.01" value={limitPrice} placeholder="150.00" onChange={(e) => setLimitPrice(e.target.value)} className="mt-1 block w-full border-2 border-foreground bg-background px-2 py-1" />
        </label>
        <label className="block text-xs">
          Time in force
          <select aria-label="Time in force" value={tif} onChange={(e) => setTif(e.target.value as "gfd" | "gtc")} className="mt-1 block w-full border-2 border-foreground bg-background px-2 py-1">
            <option value="gfd">Day (GFD)</option>
            <option value="gtc">Good til cancelled (GTC)</option>
          </select>
        </label>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="sm" disabled={!validSymbol || !r?.hasEquityQuote || quoteM.isPending} onClick={() => quoteM.mutate()}>
          {quoteM.isPending ? "Reading quote..." : "Get quote"}
        </Button>
        <Button variant="outline" size="sm" disabled={!canSubmit} onClick={handleSubmit}>
          {submitM.isPending ? "Reviewing and submitting..." : "Review and submit equity order"}
        </Button>
        {estNotional !== null && <span className="font-mono text-xs">Est. cost: ${estNotional.toFixed(2)}</span>}
      </div>

      {quoteM.data && (
        <p className="mt-2 font-mono text-xs" role="status">
          {quoteM.data.symbol}: price {quoteM.data.price === null ? "unknown" : `$${quoteM.data.price.toFixed(2)}`}
          {quoteM.data.bid !== null ? ` · bid $${quoteM.data.bid.toFixed(2)}` : ""}
          {quoteM.data.ask !== null ? ` · ask $${quoteM.data.ask.toFixed(2)}` : ""}
        </p>
      )}
      {quoteM.error && <p role="alert" className="mt-2 text-xs text-destructive">{quoteM.error.message}</p>}

      {submitM.data && (
        <div
          role="status"
          className={`mt-3 border-2 p-2 text-xs ${
            submitM.data.status === "submitted"
              ? "border-on"
              : submitM.data.status === "pending_approval"
                ? "border-foreground bg-muted"
                : "border-destructive"
          }`}
        >
          <div className="font-bold">
            {submitM.data.status === "submitted"
              ? "Order submitted"
              : submitM.data.status === "pending_approval"
                ? "Pending Robinhood human approval"
                : "Order not placed"}
          </div>
          <div>{submitM.data.detail}</div>
          {submitM.data.approvalUrl && (
            <a href={submitM.data.approvalUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block underline">
              Open Robinhood approval prompt
            </a>
          )}
        </div>
      )}
      {(submitM.error || cancelM.error) && <p role="alert" className="mt-2 text-xs text-destructive">{(submitM.error ?? cancelM.error)?.message}</p>}
      {cancelM.data && <p role="status" className="mt-2 font-mono text-xs">{cancelM.data.detail}</p>}

      <div className="mt-3">
        <h5 className="stencil text-xs">Recent Agentic equity orders</h5>
        {(ordersQ.data ?? []).length === 0 ? (
          <p className="mt-1 text-xs text-muted-foreground">None yet.</p>
        ) : (
          <ul className="mt-1 space-y-1 text-xs">
            {(ordersQ.data ?? []).map((o) => {
              const cancellable = (o.status === "submitted" || o.status === "pending_approval") && Boolean(o.venue_order_id) && Boolean(r?.hasOrderCancel);
              return (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-line-soft py-1 font-mono">
                  <span className="break-words">
                    {o.created_at.slice(0, 16)} · BUY {o.quantity} {o.symbol} @ ${Number(o.limit_price).toFixed(2)} · {o.status.replace("_", " ")}
                    {o.venue_order_id ? ` · ${o.venue_order_id}` : ""}
                  </span>
                  {cancellable && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={cancelM.isPending}
                      onClick={() => {
                        void askConfirm({
                          title: `Cancel Robinhood order ${o.venue_order_id}?`,
                          lines: [`Requests cancellation of BUY ${o.quantity} ${o.symbol} via Robinhood Agentic.`],
                          confirmLabel: "Cancel order",
                        }).then((yes) => { if (yes) cancelM.mutate(o.id); });
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}