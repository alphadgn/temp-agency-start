import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { SpotEntry } from "@/domain/strategy";
import { setStrategyEntry } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";

const OPTIONS: readonly { value: SpotEntry; label: string }[] = [
  { value: "both", label: "Dips and breakouts" },
  { value: "dip", label: "Dips only (below the average)" },
  { value: "breakout", label: "Breakouts only (above the average)" },
];

/**
 * Which side of the recent average the TEMP may buy on. Every entry is a buy:
 * a breakout entry buys a rise, it never shorts.
 */
export function EntrySide({ strategyId, current }: { strategyId: string; current: SpotEntry }) {
  const qc = useQueryClient();
  const save = useServerFn(setStrategyEntry);
  const [value, setValue] = useState<SpotEntry>(current);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const inputId = `entry-${strategyId}`;

  const onSave = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await save({ data: { id: strategyId, entry: value } });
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
      <label htmlFor={inputId} className="stencil block text-xs">Buy entry</label>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <select
          id={inputId}
          value={value}
          onChange={(e) => setValue(e.target.value as SpotEntry)}
          className="min-h-11 border-2 border-line bg-paper px-2 font-mono text-sm text-ink"
        >
          {OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void onSave()}
          disabled={busy || value === current}
          className="stencil min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
        >
          {busy ? "Saving." : "Save entry"}
        </button>
      </div>
      <p className="mt-1 font-mono text-[11px]">
        Dip: buys when the price is the entry % below its recent hourly average. Breakout: buys when it is the entry % above it. Both: either one, so there are more chances to get in. Every entry is a buy with the same stop-loss and caps.
      </p>
      {msg && (
        <p className={`mt-1 font-mono text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`} role="status">{msg.text}</p>
      )}
    </div>
  );
}
