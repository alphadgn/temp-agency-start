import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { setStrategyStake } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";

/**
 * The amount the TEMP spends on one buy, editable on the strategy itself.
 * The server checks it against the daily cap; spot is buy-only, so this sizes
 * a buy and never a short.
 */
export function PerTradeAmount({ strategyId, current }: { strategyId: string; current: number }) {
  const qc = useQueryClient();
  const save = useServerFn(setStrategyStake);
  const [value, setValue] = useState(String(current));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const inputId = `stake-${strategyId}`;

  const onSave = async () => {
    const usd = Number(value);
    if (!Number.isFinite(usd) || usd <= 0) {
      setMsg({ ok: false, text: "Enter an amount above $0." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const r = await save({ data: { id: strategyId, usd } });
      if (r.ok) {
        setMsg({ ok: true, text: `Saved: each buy is now up to $${r.usd.toFixed(2)}. It applies from the next run.` });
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
      <label htmlFor={inputId} className="stencil block text-xs">Amount per trade, $</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <input
          id={inputId}
          type="number"
          inputMode="decimal"
          min={0.01}
          step="0.01"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="min-h-11 w-32 border-2 border-line bg-paper px-2 font-mono text-sm text-ink"
        />
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={busy || Number(value) === current}
          className="stencil min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
        >
          {busy ? "Saving." : "Save amount"}
        </button>
      </div>
      <p className="mt-1 font-mono text-[11px]">
        The most the TEMP spends on one buy. Buys only: spot never shorts. Kraken refuses orders below its minimum, about $5 for BTC, ETH and SOL.
      </p>
      {msg && (
        <p className={`mt-1 font-mono text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`} role="status">{msg.text}</p>
      )}
    </div>
  );
}
