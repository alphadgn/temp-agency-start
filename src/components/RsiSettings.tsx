import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { setStrategyRsi } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";

/**
 * RSI levels for one strategy. Oversold is an extra way into a buy; overbought
 * sells a position the app opened, only when it is in profit after fees.
 * 0 switches the buy off, 100 switches the sell off.
 */
export function RsiSettings({ strategyId, buyBelow, sellAbove }: { strategyId: string; buyBelow: number; sellAbove: number }) {
  const qc = useQueryClient();
  const save = useServerFn(setStrategyRsi);
  const [buy, setBuy] = useState(String(buyBelow));
  const [sell, setSell] = useState(String(sellAbove));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const buyId = `rsi-buy-${strategyId}`;
  const sellId = `rsi-sell-${strategyId}`;
  const changed = Number(buy) !== buyBelow || Number(sell) !== sellAbove;

  const onSave = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await save({ data: { id: strategyId, buyBelow: Number(buy), sellAbove: Number(sell) } });
      if (r.ok) {
        setMsg({ ok: true, text: "Saved. It applies from the next run." });
        await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
      } else {
        setMsg({ ok: false, text: r.reason });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Not saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 border-2 border-line p-3">
      <p className="stencil text-xs">RSI signal</p>
      <div className="mt-1 flex flex-wrap items-end gap-2">
        <label htmlFor={buyId} className="font-mono text-xs">
          Buy at or below
          <input
            id={buyId}
            type="number"
            inputMode="numeric"
            min={0}
            max={99}
            value={buy}
            onChange={(e) => setBuy(e.target.value)}
            className="mt-1 block min-h-11 w-24 border-2 border-line bg-paper px-2 font-mono text-sm text-ink"
          />
        </label>
        <label htmlFor={sellId} className="font-mono text-xs">
          Sell at or above
          <input
            id={sellId}
            type="number"
            inputMode="numeric"
            min={1}
            max={100}
            value={sell}
            onChange={(e) => setSell(e.target.value)}
            className="mt-1 block min-h-11 w-24 border-2 border-line bg-paper px-2 font-mono text-sm text-ink"
          />
        </label>
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={busy || !changed}
          className="stencil min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
        >
          {busy ? "Saving." : "Save RSI"}
        </button>
      </div>
      <p className="mt-1 font-mono text-[11px]">
        RSI(14) on hourly candles. Buy: RSI at or below the level opens a buy even when the dip is short of the entry %, so there are more chances to get in (0 = off; not used on breakouts-only). Sell: RSI at or above the level sells a position the app opened, only when it is in profit after fees (100 = off). The stop-loss, take-profit and every cap still apply.
      </p>
      {msg && (
        <p className={`mt-1 font-mono text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`} role="status">{msg.text}</p>
      )}
    </div>
  );
}
