import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import type { StrategyRule } from "@/domain/strategy";
import { spotEdgeFloorPoints } from "@/domain/strategy";
import { setStrategyNumbers } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";

/**
 * The editable numbers of a holder's own strategy: entry edge %, stop-loss %,
 * take-profit %, trailing %, stake, max open and daily cap. Applied to every
 * rule; the server re-validates each rule before saving. 0 switches an exit off.
 */
export function RuleNumbers({ strategyId, rule }: { strategyId: string; rule: StrategyRule }) {
  const qc = useQueryClient();
  const save = useServerFn(setStrategyNumbers);
  const initial = {
    spot_edge_floor_points: String(spotEdgeFloorPoints(rule)),
    stop_loss_pct: String(rule.stop_loss_pct ?? 0),
    take_profit_pct: String(rule.take_profit_pct ?? 0),
    trailing_stop_pct: String(rule.trailing_stop_pct ?? 0),
    max_stake_usd: String(rule.max_stake_usd),
    max_open_positions: String(rule.max_open_positions),
    daily_cap_usd: String(rule.daily_cap_usd),
  };
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = (Object.keys(initial) as (keyof typeof initial)[]).some((k) => v[k] !== initial[k]);

  const field = (key: keyof typeof initial, label: string, step = "0.01") => (
    <label className="flex flex-col gap-1">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        step={step}
        min={0}
        value={v[key]}
        onChange={(e) => setV({ ...v, [key]: e.target.value })}
        className="min-h-11 border-2 border-line bg-paper px-2 text-base text-ink"
      />
    </label>
  );

  const onSave = async () => {
    const n = (s: string) => (s.trim() === "" ? NaN : Number(s));
    const opt = (s: string) => (s.trim() === "" || Number(s) === 0 ? null : Number(s));
    setBusy(true);
    setMsg(null);
    try {
      const r = await save({
        data: {
          id: strategyId,
          numbers: {
            spot_edge_floor_points: n(v.spot_edge_floor_points),
            stop_loss_pct: opt(v.stop_loss_pct),
            take_profit_pct: opt(v.take_profit_pct),
            trailing_stop_pct: opt(v.trailing_stop_pct),
            max_stake_usd: n(v.max_stake_usd),
            max_open_positions: n(v.max_open_positions),
            daily_cap_usd: n(v.daily_cap_usd),
          },
        },
      });
      if (r.ok) {
        setMsg({ ok: true, text: "Saved on every rule. It applies from the next run; open positions keep the exits they opened with." });
        await qc.invalidateQueries({ queryKey: [...STRATEGIES_KEY] });
      } else setMsg({ ok: false, text: r.reason });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Not saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 border-2 border-line p-3 font-mono text-[11px]">
      <p className="stencil text-xs">Edit this strategy's numbers</p>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
        {field("spot_edge_floor_points", "Entry edge, % from the hourly mean")}
        {field("stop_loss_pct", "Stop-loss, % (0 = off)")}
        {field("take_profit_pct", "Take-profit, % (0 = off)")}
        {field("trailing_stop_pct", "Trailing stop, % (0 = off)")}
        {field("max_stake_usd", "Stake per trade, $")}
        {field("max_open_positions", "Max open positions", "1")}
        {field("daily_cap_usd", "Daily cap, $")}
      </div>
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={busy || !changed}
        className="stencil mt-3 min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
      >
        {busy ? "Saving." : "Save numbers"}
      </button>
      {msg && (
        <p role="status" className={`mt-2 text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`}>
          {msg.text}
        </p>
      )}
    </div>
  );
}
