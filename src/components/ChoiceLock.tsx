import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * One list of setup options. Unavailable rows stay grey. After a choice,
 * every other row greys and cannot be clicked or focused. Only Change
 * clears the choice.
 */
export interface LockOption {
  readonly id: string;
  readonly name: string;
  readonly summary?: string;
  readonly how?: string;
  readonly tag?: string;
  readonly unavailable?: boolean;
  readonly className?: string;
  readonly heading?: string;
}

export function LockedChoices({
  label,
  options,
  value,
  onChange,
  onClear,
}: {
  label: string;
  options: readonly LockOption[];
  value: string;
  onChange: (id: string) => void;
  onClear: () => void;
}) {
  return (
    <div role="listbox" aria-label={label} className="grid max-h-[min(50vh,28rem)] gap-1 overflow-y-auto overscroll-contain">
      {options.map((option) => {
        const selected = value !== "" && value === option.id;
        const locked = value !== "" && !selected;
        const blocked = option.unavailable === true || locked;
        return (
          <div key={option.id} className="min-w-0">
            {option.heading ? (
              <p className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-wide text-[#f5c518]">{option.heading}</p>
            ) : null}
            <div
              className={cn(
                "min-w-0 rounded-lg border border-line bg-paper px-3 py-2 text-left text-ink",
                selected && "border-l-4 border-l-[#f5c518] bg-[#f5c518]/10",
                blocked && "bg-sunk text-ink-muted",
                option.className && !blocked ? option.className : "",
              )}
            >
              <div className="flex min-h-11 items-start justify-between gap-3">
                <button
                  type="button"
                  role="option"
                  aria-selected={selected}
                  aria-disabled={blocked || selected}
                  disabled={blocked || selected}
                  tabIndex={blocked ? -1 : 0}
                  onClick={() => {
                    if (blocked || selected) return;
                    onChange(option.id);
                  }}
                  className="block min-h-11 min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-left text-sm text-inherit disabled:cursor-not-allowed"
                >
                  <span className="block font-semibold">
                    {option.name}
                    {selected ? " ✓" : ""}
                    {option.tag ? <span className="ml-2 text-[10px] font-semibold uppercase tracking-wide text-[#f5c518]">{option.tag}</span> : null}
                  </span>
                  {option.summary ? <span className="mt-0.5 block text-xs leading-snug text-ink-muted">{option.summary}</span> : null}
                </button>
                {selected ? (
                  <button type="button" className="shrink-0 appearance-none border-0 bg-transparent p-0 text-xs text-[#f5c518] underline" onClick={onClear}>
                    Change
                  </button>
                ) : null}
              </div>
              {option.how ? (
                <details className="mt-1">
                  <summary className="min-h-11 cursor-pointer text-xs text-[#f5c518] underline">How it works</summary>
                  <p className="mt-1 text-sm leading-snug">{option.how}</p>
                </details>
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function ChoiceDropdown({
  label,
  placeholder,
  valueLabel,
  open,
  onToggle,
  children,
}: {
  label: string;
  placeholder: string;
  valueLabel: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <span className="mb-1 block text-sm text-ink">{label}</span>
      <button
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={onToggle}
        className="flex min-h-11 w-full appearance-none items-center justify-between gap-3 rounded-lg border border-line bg-paper px-3 text-left text-sm text-ink"
      >
        <span className="min-w-0 flex-1 truncate text-left">{valueLabel || placeholder}</span>
        <span aria-hidden className="shrink-0">{open ? "▴" : "▾"}</span>
      </button>
      {open ? <div className="mt-1 min-w-0">{children}</div> : null}
    </div>
  );
}

/** A dollar amount with the $ inside the field, in front of the number. */
export function UsdAmount({
  id,
  label,
  value,
  onChange,
  min,
  max,
  step,
}: {
  id?: string;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  min?: number;
  max?: number;
  step?: number;
}) {
  return (
    <label className="block text-sm text-ink" htmlFor={id}>
      {label}
      <span className="mt-1 flex min-h-11 w-full items-center rounded-lg border border-line bg-paper px-3">
        <span className="text-base text-[#f5c518]">$</span>
        <input
          id={id}
          aria-label={label}
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="min-w-0 flex-1 appearance-none border-0 bg-transparent p-0 text-base text-ink outline-none"
        />
      </span>
    </label>
  );
}
