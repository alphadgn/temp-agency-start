import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";

import { SIGNALS, type SignalFilters, type SignalOp } from "@/domain/signals";
import { readSignalBoard, setSignalFilters } from "@/lib/probability.functions";
import { Term } from "@/components/Term";
import { useAuth } from "@/lib/auth";

/**
 * Optional signal filters for a saved strategy. Every one is off by default;
 * switching one on adds a line to the rule checks. A filter that is on and
 * cannot be read blocks the entry. Saved on the server, which re-validates it.
 */
export function SignalFiltersEditor({ strategyId, current }: { strategyId: string; current: SignalFilters | null | undefined }) {
  const qc = useQueryClient();
  const save = useServerFn(setSignalFilters);
  const [draft, setDraft] = useState<Record<string, { on: boolean; op: SignalOp; value: number }>>(() =>
    Object.fromEntries(SIGNALS.map((s) => [s.id, { on: !!current?.[s.id], op: current?.[s.id]?.op ?? s.defaultOp, value: current?.[s.id]?.value ?? s.defaultValue }])),
  );
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [pair, setPair] = useState<"XBT/USDC" | "ETH/USDC" | "SOL/USDC">("XBT/USDC");
  const board = useServerFn(readSignalBoard);
  const { user, ready } = useAuth();
  const live = useQuery({ queryKey: ["signal-board", pair], queryFn: () => board({ data: { pair } }), enabled: open && ready && !!user, refetchInterval: 60_000, staleTime: 50_000 });
  const shown = (id: string, unit: string) => {
    if (live.isLoading) return "reading";
    const r = live.data?.readings[id];
    if (!r) return "unavailable";
    if (r.value === null) return `unavailable${r.note ? ` (${r.note})` : ""}`;
    const v = Math.abs(r.value) >= 1000 ? Math.round(r.value).toLocaleString() : String(Math.round(r.value * 100) / 100);
    const age = r.at === null || !live.data ? "" : `, ${Math.max(0, Math.round((live.data.at - r.at) / 60_000))} min old`;
    return `${v}${unit === "%" ? "%" : unit ? ` ${unit}` : ""}${r.n !== undefined ? ` (n=${r.n})` : ""}${r.note ? ` · ${r.note}` : ""}${age}`;
  };
  const onSave = async () => {
    setBusy(true);
    setMsg(null);
    const filters = Object.fromEntries(Object.entries(draft).filter(([, v]) => v.on).map(([k, v]) => [k, { op: v.op, value: v.value }]));
    try {
      const r = await save({ data: { id: strategyId, filters } });
      setMsg(r.ok ? (r.changed.length ? "Saved. Applies from the next run." : "No change.") : r.reason);
      if (r.ok) await qc.invalidateQueries({ queryKey: ["strategies"] });
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Not saved.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="mt-4 border-2 border-line-soft p-3" onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary className="stencil cursor-pointer text-xs">Optional signal filters (all off by default)</summary>
      <p className="mt-2 text-xs text-ink-muted">
        Each one adds a check before a buy. Off, the strategy behaves exactly as now. On and unreadable (feed missing), it blocks the buy. Guards only ever block an entry; they never place an order.
      </p>
      <label className="mt-2 flex flex-wrap items-center gap-2 font-mono text-xs">
        Live values for
        <select aria-label="Pair for live signal values" className="min-h-11 border-2 border-line bg-paper px-1" value={pair} onChange={(e) => setPair(e.target.value as typeof pair)}>
          <option value="XBT/USDC">XBT/USDC</option>
          <option value="ETH/USDC">ETH/USDC</option>
          <option value="SOL/USDC">SOL/USDC</option>
        </select>
        <span className="text-ink-muted">(refreshed every minute; analogue values use the 3.5% house stop, 3% target, 72 h)</span>
      </label>
      <ul className="mt-2 space-y-2">
        {SIGNALS.map((s) => {
          const d = draft[s.id]!;
          return (
            <li key={s.id} className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <label className="flex min-h-11 items-center gap-2">
                <input type="checkbox" checked={d.on} onChange={(e) => setDraft({ ...draft, [s.id]: { ...d, on: e.target.checked } })} />
                <span>{s.term ? <Term name={s.term}>{s.label}</Term> : s.label}</span>
              </label>
              {s.kind === "filter" ? (
                <>
                  <select aria-label={`${s.label} comparison`} className="border-2 border-line bg-paper px-1 py-1" value={d.op} onChange={(e) => setDraft({ ...draft, [s.id]: { ...d, op: e.target.value as SignalOp } })}>
                    <option value="gte">at least</option>
                    <option value="lte">at most</option>
                  </select>
                  <input
                    aria-label={`${s.label} threshold`}
                    type="number"
                    min={s.min}
                    max={s.max}
                    step={s.step}
                    value={d.value}
                    onChange={(e) => setDraft({ ...draft, [s.id]: { ...d, value: Number(e.target.value) } })}
                    className="w-24 border-2 border-line bg-paper px-1 py-1"
                  />
                  <span className="text-ink-muted">{s.unit} ({s.min} to {s.max})</span>
                </>
              ) : (
                <span className="text-ink-muted">blocks the entry when flagged</span>
              )}
              <span className="basis-full text-[11px]">Now: {shown(s.id, s.unit)}</span>
              <span className="basis-full text-[11px] text-ink-muted">{s.use} Source: {s.source}.</span>
            </li>
          );
        })}
      </ul>
      <button type="button" disabled={busy} onClick={() => void onSave()} className="stencil mt-3 min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs">
        {busy ? "Saving…" : "Save filters"}
      </button>
      {msg && <p className="mt-2 font-mono text-xs">{msg}</p>}
    </details>
  );
}
