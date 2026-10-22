import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SHORT_DEFAULTS, SHORT_NAME, SHORT_PAPER_ONLY_REASON, SHORT_THEME, type ShortParams } from "@/domain/short";
import { saveShortStrategy, setShortParams, type StoredStrategy } from "@/lib/strategy.functions";
import { STRATEGIES_KEY } from "@/lib/strategies";
import { GoLiveActions } from "@/components/GoLiveActions";

type Draft = Record<keyof Omit<ShortParams, "assets" | "quote">, string>;

const toDraft = (p: ShortParams): Draft => ({
  entry_pct: String(p.entry_pct),
  rsi_enter_above: String(p.rsi_enter_above),
  stop_loss_pct: String(p.stop_loss_pct),
  take_profit_pct: String(p.take_profit_pct),
  trailing_stop_pct: String(p.trailing_stop_pct ?? 0),
  max_hold_hours: String(p.max_hold_hours ?? 0),
  stake_usd: String(p.stake_usd),
  max_open_positions: String(p.max_open_positions),
  daily_cap_usd: String(p.daily_cap_usd),
  slippage_bps: String(p.slippage_bps),
});

const fromDraft = (d: Draft, base: ShortParams): unknown => {
  const n = (s: string) => (s.trim() === "" ? NaN : Number(s));
  const opt = (s: string) => (s.trim() === "" || Number(s) === 0 ? null : Number(s));
  return {
    assets: base.assets,
    quote: base.quote,
    entry_pct: n(d.entry_pct),
    rsi_enter_above: n(d.rsi_enter_above),
    stop_loss_pct: n(d.stop_loss_pct),
    take_profit_pct: n(d.take_profit_pct),
    trailing_stop_pct: opt(d.trailing_stop_pct),
    max_hold_hours: opt(d.max_hold_hours),
    stake_usd: n(d.stake_usd),
    max_open_positions: n(d.max_open_positions),
    daily_cap_usd: n(d.daily_cap_usd),
    slippage_bps: n(d.slippage_bps),
  };
};

function Fields({ d, set }: { d: Draft; set: (d: Draft) => void }) {
  const f = (key: keyof Draft, label: string) => (
    <label className="flex flex-col gap-1 font-mono text-[11px]">
      <span>{label}</span>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        value={d[key]}
        onChange={(e) => set({ ...d, [key]: e.target.value })}
        className="min-h-11 border-2 border-line bg-paper px-2 text-base"
      />
    </label>
  );
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
      {f("entry_pct", "Entry: % above the hourly mean")}
      {f("rsi_enter_above", "Or RSI at or above (100 = off)")}
      {f("stop_loss_pct", "Stop-loss, % above entry")}
      {f("take_profit_pct", "Take-profit, % below entry")}
      {f("trailing_stop_pct", "Trailing stop, % (0 = off)")}
      {f("max_hold_hours", "Max hold, hours (0 = off)")}
      {f("stake_usd", "Stake per short, $ (paper)")}
      {f("max_open_positions", "Max open shorts")}
      {f("daily_cap_usd", "Daily cap, $ (paper)")}
      {f("slippage_bps", "Max spread, bp")}
    </div>
  );
}

/** Create a Short (paper) strategy. Saving does not arm it; it can only Go paper. */
export function ShortStrategyCard() {
  const save = useServerFn(saveShortStrategy);
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(toDraft(SHORT_DEFAULTS));
  const [state, setState] = useState<{ busy: boolean; msg: string | null; err: boolean }>({ busy: false, msg: null, err: false });

  const onSave = async () => {
    setState({ busy: true, msg: null, err: false });
    try {
      await save({ data: { params: fromDraft(d, SHORT_DEFAULTS) } });
      await qc.invalidateQueries({ queryKey: STRATEGIES_KEY });
      setState({ busy: false, msg: "Saved. Press Go paper on it below to arm it.", err: false });
    } catch (e) {
      setState({ busy: false, msg: e instanceof Error ? e.message : "Couldn't save", err: true });
    }
  };

  return (
    <section className="panel mt-6 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">{SHORT_NAME}</h2>
        <span className="stencil border-2 border-line bg-paper px-2 py-1">PAPER</span>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-ink-muted">{SHORT_THEME}</p>
      <ul className="mt-2 list-disc pl-5 text-sm">
        <li>Entry: the bid at least the entry % above the hourly mean (the same 1h candles as the Re-entry strategy), or RSI(14) at or above the RSI level.</li>
        <li>Exits: stop-loss % above the entry, take-profit % below it, an optional trailing stop that only moves down, and an optional max hold. Checked every minute.</li>
        <li>Profit and loss: entry proceeds minus the cost to buy back, fees on both legs, shown on the Employment Record as PAPER.</li>
      </ul>
      <p className="mt-2 border-2 border-line p-2 font-mono text-xs">{SHORT_PAPER_ONLY_REASON}</p>
      <Fields d={d} set={setD} />
      <p className="mt-2 font-mono text-[11px] text-ink-muted">Markets: BTC, ETH and SOL vs USDC, priced from Kraken's public quotes.</p>
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={state.busy}
        className="stencil mt-3 min-h-11 border-2 border-line bg-lime px-3 py-2 text-xs hard-sm disabled:opacity-50"
      >
        {state.busy ? "Saving" : "Save Short (paper) strategy"}
      </button>
      {state.msg && <p role="status" className={`mt-2 font-mono text-xs ${state.err ? "text-tie" : ""}`}>{state.msg}</p>}
    </section>
  );
}

/** A saved Short (paper) strategy: its settings, editable, and Go paper. Go live is disabled. */
export function SavedShortCard({ s }: { s: StoredStrategy }) {
  const qc = useQueryClient();
  const update = useServerFn(setShortParams);
  const base = s.short ?? SHORT_DEFAULTS;
  const [d, setD] = useState<Draft>(toDraft(base));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const onSave = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await update({ data: { id: s.id, params: fromDraft(d, base) } });
      if (r.ok) {
        setMsg({ ok: true, text: "Saved. It applies from the next run; open shorts keep the exits they opened with." });
        await qc.invalidateQueries({ queryKey: STRATEGIES_KEY });
      } else setMsg({ ok: false, text: r.reason });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Not saved." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <article className="panel p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base">{s.name}</h3>
        <span className="flex gap-2">
          <span className="stencil border-2 border-line bg-paper px-2 py-1">PAPER</span>
          <span className={`stencil border-2 border-line px-2 py-1 ${s.armed ? "bg-lime" : "bg-paper"}`}>{s.armed ? "armed" : "inert"}</span>
        </span>
      </div>
      <p className="mt-1 font-mono text-xs text-ink-muted">saved {new Date(s.createdAt).toISOString().slice(0, 16).replace("T", " ")} · {base.assets.join(", ")} vs {base.quote}</p>
      <Fields d={d} set={setD} />
      <button
        type="button"
        onClick={() => void onSave()}
        disabled={busy}
        className="stencil mt-3 min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
      >
        {busy ? "Saving." : "Save settings"}
      </button>
      {msg && <p role="status" className={`mt-2 font-mono text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`}>{msg.text}</p>}
      <p className="mt-3 text-sm">{s.armed ? "Armed: it trades paper money on every desk run." : "A saved strategy places nothing until you press Go paper."}</p>
      <GoLiveActions strategyId={s.id} venue="kraken" armed={s.armed} paperOnly={SHORT_PAPER_ONLY_REASON} />
    </article>
  );
}
