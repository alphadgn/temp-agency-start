import { useMemo, useState } from "react";
import { Glossed } from "@/components/Term";

import type { ParamSpec, ParamValue } from "@/domain/strategy-params";

/**
 * Every setting a strategy's evaluator reads, grouped as Entry (signal, then
 * size and caps) and Exit, each with its unit, range, default and what it
 * does. Editing is local until Save; the server validates every value.
 */

type Draft = Record<string, string | boolean | string[]>;

const toDraft = (specs: readonly ParamSpec[], values: Record<string, ParamValue>): Draft => {
  const d: Draft = {};
  for (const s of specs) {
    const v = values[s.key];
    if (s.kind === "toggle") d[s.key] = v === true;
    else if (s.kind === "multi") d[s.key] = Array.isArray(v) ? [...(v as string[])] : [];
    else d[s.key] = v === null || v === undefined ? "" : String(v);
  }
  return d;
};

const fromDraft = (specs: readonly ParamSpec[], d: Draft): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const s of specs) {
    const v = d[s.key];
    if (s.kind === "number") out[s.key] = typeof v === "string" && v.trim() === "" ? null : Number(v);
    else out[s.key] = v;
  }
  return out;
};

const fmtDefault = (s: ParamSpec): string => {
  const v = s.defaultValue;
  if (v === null) return s.blank ? "blank" : "off";
  if (Array.isArray(v)) return "all";
  if (typeof v === "boolean") return v ? "on" : "off";
  const opt = s.options?.find((o) => String(o.value) === String(v));
  if (opt) return opt.label;
  return `${s.unit === "$" ? "$" : ""}${v}${s.unit && s.unit !== "$" ? ` ${s.unit}` : ""}`;
};

export function StrategyParamsEditor({
  title,
  specs,
  values,
  effective = {},
  fixedNotes = [],
  naOnSpot = [],
  onSave,
  saveLabel = "Save settings",
  savedText = "Saved. It applies from the next run; open positions keep the exits they opened with.",
  requireChange = true,
}: {
  title: string;
  specs: readonly ParamSpec[];
  values: Record<string, ParamValue>;
  /** Extra text after a field's value, e.g. "effective $6". */
  effective?: Record<string, string>;
  fixedNotes?: readonly string[];
  /** Prediction-market fields shown read-only as "n/a on spot". */
  naOnSpot?: readonly { label: string; value: string }[];
  onSave: (values: Record<string, unknown>) => Promise<{ ok: true } | { ok: false; reason: string }>;
  saveLabel?: string;
  savedText?: string;
  /** False on a create form: saving the defaults is allowed. */
  requireChange?: boolean;
}) {
  const initial = useMemo(() => toDraft(specs, values), [specs, values]);
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changed = specs.some((s) => JSON.stringify(d[s.key]) !== JSON.stringify(initial[s.key]));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await onSave(fromDraft(specs, d));
      setMsg(r.ok ? { ok: true, text: savedText } : { ok: false, text: r.reason });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Not saved." });
    } finally {
      setBusy(false);
    }
  };

  const field = (s: ParamSpec) => {
    const range =
      s.kind === "number"
        ? `${s.min ?? 0} to ${s.max ?? "any"}${s.unit ? ` ${s.unit}` : ""}${s.off ? ` · ${s.off.label}` : ""}${s.blank ? ` · ${s.blank}` : ""}`
        : null;
    const id = `param-${s.key}`;
    return (
      <div key={s.key} className="flex flex-col gap-1 border-b border-line-soft pb-2">
        <label htmlFor={id} className="flex flex-wrap items-baseline justify-between gap-x-2">
          <span className="font-semibold">
            <Glossed text={s.label} />
            {s.unit && s.kind === "number" ? `, ${s.unit}` : ""}
          </span>
          <span className="text-ink-muted">default {fmtDefault(s)}</span>
        </label>
        {s.kind === "number" && (
          <input
            id={id}
            type="number"
            inputMode="decimal"
            min={s.min}
            max={s.max}
            step={s.step ?? (s.integer ? 1 : 0.01)}
            value={d[s.key] as string}
            placeholder={s.blank ? "blank" : undefined}
            onChange={(e) => setD({ ...d, [s.key]: e.target.value })}
            className="min-h-11 border-2 border-line bg-paper px-2 text-base text-ink"
          />
        )}
        {s.kind === "select" && (
          <select
            id={id}
            value={d[s.key] as string}
            onChange={(e) => setD({ ...d, [s.key]: e.target.value })}
            className="min-h-11 border-2 border-line bg-paper px-2 text-base text-ink"
          >
            {s.options?.map((o) => (
              <option key={String(o.value)} value={String(o.value)}>
                {o.label}
              </option>
            ))}
          </select>
        )}
        {s.kind === "toggle" && (
          <span className="flex min-h-11 items-center gap-2">
            <input id={id} type="checkbox" checked={d[s.key] === true} onChange={(e) => setD({ ...d, [s.key]: e.target.checked })} className="size-5" />
            <span>{d[s.key] === true ? "on" : "off"}</span>
          </span>
        )}
        {s.kind === "multi" && (
          <span id={id} className="flex flex-wrap gap-x-3 gap-y-1">
            {s.options?.map((o) => {
              const list = (d[s.key] as string[]) ?? [];
              const on = list.includes(String(o.value));
              return (
                <label key={String(o.value)} className="flex min-h-11 items-center gap-2">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() => setD({ ...d, [s.key]: on ? list.filter((x) => x !== o.value) : [...list, String(o.value)] })}
                    className="size-5"
                  />
                  {o.label}
                </label>
              );
            })}
          </span>
        )}
        <span className="text-ink-muted">
          {s.use}
          {range ? ` Range: ${range}.` : ""}
          {effective[s.key] ? ` Now: ${effective[s.key]}.` : ""}
        </span>
      </div>
    );
  };

  const group = (heading: string, list: readonly ParamSpec[]) =>
    list.length === 0 ? null : (
      <div className="mt-3">
        <p className="stencil text-xs">{heading}</p>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">{list.map(field)}</div>
      </div>
    );

  return (
    <section className="mt-3 border-2 border-line p-3 font-mono text-[11px]">
      <p className="stencil text-xs">{title}</p>
      {group("Entry: signal", specs.filter((s) => s.section === "signal"))}
      {group("Entry: size and caps", specs.filter((s) => s.section === "caps"))}
      {group("Exit", specs.filter((s) => s.section === "exit"))}
      {naOnSpot.length > 0 && (
        <p className="mt-3 text-ink-muted">
          n/a on spot (prediction markets only, not used here): {naOnSpot.map((f) => `${f.label} ${f.value}`).join(" · ")}
        </p>
      )}
      {fixedNotes.length > 0 && (
        <ul className="mt-2 list-disc pl-5 text-ink-muted">
          {fixedNotes.map((n) => (
            <li key={n}>Fixed, not a setting: {n}</li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => void save()}
        disabled={busy || (requireChange && !changed)}
        className="stencil mt-3 min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
      >
        {busy ? "Saving." : saveLabel}
      </button>
      {msg && (
        <p role="status" className={`mt-2 text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
