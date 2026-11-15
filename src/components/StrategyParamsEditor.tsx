import { useMemo, useState } from "react";
import { Glossed } from "@/components/Term";

import type { ParamSpec, ParamValue } from "@/domain/strategy-params";
import { changedFields, stepProblems, wizardSteps, type DraftValue } from "@/domain/settings-wizard";

/**
 * Every setting a strategy's evaluator reads, behind "Edit settings": a
 * guided flow (Entry signal -> Size & caps -> Exits -> Order type -> Optional
 * filters -> Review & save). Each step shows only its own questions; required
 * ones must be answered before moving on. Explanations sit behind "?".
 * Editing is local until Save; the server validates every value.
 */

type Draft = Record<string, DraftValue>;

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

const BTN = "stencil min-h-11 border-2 border-line bg-paper px-3 py-2 text-xs hard-sm disabled:opacity-50";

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
  startOpen,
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
  /** Open the flow at once (create forms). Default: collapsed behind "Edit settings". */
  startOpen?: boolean;
}) {
  const initial = useMemo(() => toDraft(specs, values), [specs, values]);
  const steps = useMemo(() => wizardSteps(specs), [specs]);
  const [open, setOpen] = useState(startOpen ?? !requireChange);
  const [step, setStep] = useState(0);
  const [d, setD] = useState<Draft>(initial);
  const [help, setHelp] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const changes = changedFields(specs, initial, d);
  const current = steps[Math.min(step, steps.length - 1)]!;
  const problems = stepProblems(current, d);
  const allProblems = steps.flatMap((s) => stepProblems(s, d));

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await onSave(fromDraft(specs, d));
      setMsg(r.ok ? { ok: true, text: savedText } : { ok: false, text: r.reason });
      if (r.ok && requireChange) {
        setOpen(false);
        setStep(0);
      }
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
        <div className="flex flex-col gap-1">
          <label htmlFor={id} className="text-sm font-semibold">
            <Glossed text={s.label} />
            {s.unit && s.unit !== "$" && s.kind === "number" ? `, ${s.unit}` : ""}
          </label>
          <span className="flex items-center gap-2 text-sm text-ink-muted">
            default {fmtDefault(s)}
            <button
              type="button"
              aria-expanded={help[s.key] === true}
              aria-label={`What ${s.label} does`}
              onClick={() => setHelp({ ...help, [s.key]: !help[s.key] })}
              className="inline-flex size-11 appearance-none items-center justify-center border-2 border-line bg-paper text-sm leading-none"
            >
              ?
            </button>
          </span>
        </div>
        {s.kind === "number" && s.unit === "$" && (
          <span className="flex min-h-11 w-full items-center border-2 border-line bg-paper px-3">
            <span className="text-base text-[#f5c518]">$</span>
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
              className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-base text-ink outline-none"
            />
          </span>
        )}
        {s.kind === "number" && s.unit !== "$" && (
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
          <select id={id} value={d[s.key] as string} onChange={(e) => setD({ ...d, [s.key]: e.target.value })} className="min-h-11 border-2 border-line bg-paper px-2 text-base text-ink">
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
                  <input type="checkbox" checked={on} onChange={() => setD({ ...d, [s.key]: on ? list.filter((x) => x !== o.value) : [...list, String(o.value)] })} className="size-5" />
                  {o.label}
                </label>
              );
            })}
          </span>
        )}
        {effective[s.key] && <span className="text-ink-muted">Now: {effective[s.key]}.</span>}
        {help[s.key] && (
          <span className="text-ink-muted">
            {s.use}
            {range ? ` Range: ${range}.` : ""}
          </span>
        )}
      </div>
    );
  };

  if (!open) {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className={BTN} onClick={() => { setOpen(true); setMsg(null); }}>
          Edit settings
        </button>
        <span className="font-mono text-[11px] text-ink-muted">{specs.length} settings</span>
        {msg && <p role="status" className={`w-full text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`}>{msg.text}</p>}
      </div>
    );
  }

  const isReview = current.id === "review";
  return (
    <section className="mt-3 border-2 border-line p-3 font-mono text-[11px]" aria-label={title}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="stencil text-xs">{title}</p>
        {requireChange && (
          <button type="button" className="stencil text-[11px] underline" onClick={() => { setOpen(false); setD(initial); setStep(0); }}>
            Close without saving
          </button>
        )}
      </div>
      <ol className="mt-2 flex flex-wrap gap-1" aria-label="Steps">
        {steps.map((st, i) => (
          <li key={st.id}>
            <button
              type="button"
              aria-current={i === step ? "step" : undefined}
              // Earlier steps can always be revisited; later ones only once every step before them is answered.
              disabled={i > step && steps.slice(0, i).some((x) => stepProblems(x, d).length > 0)}
              onClick={() => setStep(i)}
              className={`border-2 border-line px-2 py-1 text-[10px] disabled:opacity-50 ${i === step ? "accent-fill" : "bg-paper"}`}
            >
              {i + 1}. {st.label}
            </button>
          </li>
        ))}
      </ol>

      {!isReview && (
        <div className="mt-3">
          <p className="stencil text-xs">{current.label}</p>
          {current.id === "optional" ? (
            <details className="mt-2" open>
              <summary className="stencil cursor-pointer text-ink-muted">Advanced: optional, blank or off unless you set them</summary>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">{current.specs.map(field)}</div>
            </details>
          ) : (
            <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">{current.specs.map(field)}</div>
          )}
          {problems.length > 0 && (
            <p role="status" className="mt-2 border-2 border-tie p-1">
              Answer before moving on: {problems.join("; ")}.
            </p>
          )}
        </div>
      )}

      {isReview && (
        <div className="mt-3">
          <p className="stencil text-xs">Review & save</p>
          {changes.length === 0 ? (
            <p className="mt-2">{requireChange ? "Nothing changed yet." : "Saving the settings shown in the steps."}</p>
          ) : (
            <table className="mt-2 w-full">
              <thead>
                <tr className="text-left text-ink-muted">
                  <th className="pr-2">Setting</th>
                  <th className="pr-2">Now</th>
                  <th>After</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((c) => (
                  <tr key={c.label} className="border-t border-line-soft">
                    <td className="pr-2">{c.label}</td>
                    <td className="pr-2">{c.from}</td>
                    <td>{c.to}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {allProblems.length > 0 && <p className="mt-2 border-2 border-tie p-1">Still to answer: {allProblems.join("; ")}.</p>}
          {(naOnSpot.length > 0 || fixedNotes.length > 0) && (
            <details className="mt-2">
              <summary className="stencil cursor-pointer text-ink-muted">More: fixed rules and fields not used here</summary>
              {naOnSpot.length > 0 && <p className="mt-2 text-ink-muted">n/a on spot (prediction markets only, not used here): {naOnSpot.map((f) => `${f.label} ${f.value}`).join(" · ")}</p>}
              {fixedNotes.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-ink-muted">
                  {fixedNotes.map((n) => (
                    <li key={n}>Fixed, not a setting: {n}</li>
                  ))}
                </ul>
              )}
            </details>
          )}
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || allProblems.length > 0 || (requireChange && changes.length === 0)}
            className="stencil mt-3 min-h-11 border-2 border-line bg-amber px-3 py-2 text-xs text-ink hard-sm disabled:opacity-50"
          >
            {busy ? "Saving." : saveLabel}
          </button>
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        {step > 0 && (
          <button type="button" className={BTN} onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {!isReview && (
          <button type="button" className={BTN} disabled={problems.length > 0} onClick={() => setStep(step + 1)}>
            Next: {steps[step + 1]?.label}
          </button>
        )}
      </div>
      {msg && (
        <p role="status" className={`mt-2 text-xs ${msg.ok ? "" : "border-2 border-tie p-1"}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
