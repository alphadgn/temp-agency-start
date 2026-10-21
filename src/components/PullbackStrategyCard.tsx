import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { PULLBACK_DEFAULTS, PULLBACK_NAME, PULLBACK_THEME, type PullbackParams } from "@/domain/pullback";
import { savePullbackStrategy } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";
import { VenueSurface } from "@/components/VenueSurface";

/** The Perfect Pullback strategy: its own group in the picker, with editable parameters. */
export function PullbackStrategyCard() {
  const save = useServerFn(savePullbackStrategy);
  const qc = useQueryClient();
  const [p, setP] = useState<PullbackParams>(PULLBACK_DEFAULTS);
  const [caps, setCaps] = useState({ max_stake_usd: 50, daily_cap_usd: 150, max_open_positions: 2, slippage_bps: 30, min_liquidity_usd: 0, min_volume24h_usd: 0 });
  const [state, setState] = useState<{ busy: boolean; msg: string | null; err: boolean }>({ busy: false, msg: null, err: false });

  const num = (v: string) => (v.trim() === "" ? NaN : Number(v));
  const field = (label: string, value: number, on: (n: number) => void, unstated = false) => (
    <label className="flex flex-col gap-1 font-mono text-[11px]">
      <span>
        {label}
        {unstated && <span className="text-ink-muted"> (our default, not from the video)</span>}
      </span>
      <input
        type="number"
        inputMode="decimal"
        value={Number.isFinite(value) ? value : ""}
        onChange={(e) => on(num(e.target.value))}
        className="min-h-11 border-2 border-line bg-paper px-2 text-base"
      />
    </label>
  );

  async function onSave() {
    setState({ busy: true, msg: null, err: false });
    try {
      await save({ data: { params: p, caps } });
      await qc.invalidateQueries({ queryKey: STRATEGIES_KEY });
      setState({ busy: false, msg: "Saved. Press Go live (or Go paper) on it below; the Go live dialog asks you to agree to automatic exits.", err: false });
    } catch (e) {
      setState({ busy: false, msg: e instanceof Error ? e.message : "Couldn't save", err: true });
    }
  }

  return (
    <VenueSurface venue="kraken" className="panel mt-6 p-4">
      <p className="stencil text-ink-muted">Strategy group: Perfect Pullback</p>
      <h2 className="text-xl">{PULLBACK_NAME}</h2>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">{PULLBACK_THEME}</p>
      <ul className="mt-2 list-disc pl-5 text-sm">
        <li>Range: reward to the next resistance (swing highs, high of day, prior session high, daily 20 MA, round numbers) must be at least the R:R below, fees included.</li>
        <li>Uptrend: above session VWAP, 9 EMA above 20 EMA, higher lows and higher highs.</li>
        <li>Confirmation: a candle wicks under the 9 EMA and closes back above it, volume dries up on the pullback and returns.</li>
        <li>Stop under the trigger wick; raised to each breakout candle's low; never lowered. Trims into strength; sells all on a topping tail, the target, the stop or the maximum hold.</li>
      </ul>
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {field("Timeframe, minutes (1, 5 or 15)", p.timeframe_minutes, (n) => setP({ ...p, timeframe_minutes: (n === 1 || n === 15 ? n : 5) as 1 | 5 | 15 }), true)}
        {field("Minimum reward:risk", p.min_reward_risk, (n) => setP({ ...p, min_reward_risk: n }), true)}
        {field("Stop buffer, %", p.stop_buffer_pct, (n) => setP({ ...p, stop_buffer_pct: n }), true)}
        {field("Trim per breakout, %", p.trim_pct, (n) => setP({ ...p, trim_pct: n }), true)}
        {field("Topping tail wick / body", p.topping_tail_wick_ratio, (n) => setP({ ...p, topping_tail_wick_ratio: n }), true)}
        {field("Maximum hold, hours", p.max_hold_hours, (n) => setP({ ...p, max_hold_hours: n }), true)}
        {field("Risk per trade, $", p.risk_per_trade_usd, (n) => setP({ ...p, risk_per_trade_usd: n }))}
        {field("Stake per trade, $", caps.max_stake_usd, (n) => setCaps({ ...caps, max_stake_usd: n }))}
        {field("Daily cap, $", caps.daily_cap_usd, (n) => setCaps({ ...caps, daily_cap_usd: n }))}
        {field("Open positions", caps.max_open_positions, (n) => setCaps({ ...caps, max_open_positions: n }))}
        {field("Slippage, bp", caps.slippage_bps, (n) => setCaps({ ...caps, slippage_bps: n }))}
      </div>
      <label className="mt-3 flex min-h-11 items-center gap-2 font-mono text-xs">
        <input type="checkbox" checked={p.exit_at_target} onChange={(e) => setP({ ...p, exit_at_target: e.target.checked })} className="size-5" />
        Sell everything at the planned resistance target <span className="text-ink-muted">(our default, not from the video)</span>
      </label>
      <p className="mt-2 font-mono text-[11px] text-ink-muted">
        Markets: {p.assets.join(", ")} vs {p.quote} on Kraken (our default, not from the video). Robinhood is not configured yet for this strategy.
        Size = min(stake / entry, risk / (entry - stop)), then the daily cap, open positions and exposure caps.
      </p>
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={state.busy}
        className="stencil mt-3 min-h-11 border-2 border-line bg-lime px-3 py-2 text-xs hard-sm disabled:opacity-50"
      >
        {state.busy ? "Saving" : "Save Perfect Pullback strategy"}
      </button>
      {state.msg && <p role="status" className={`mt-2 font-mono text-xs ${state.err ? "text-tie" : ""}`}>{state.msg}</p>}
    </VenueSurface>
  );
}
