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
    <div role="listbox" aria-label={label} className="grid gap-1">
      {options.map((option) => {
        const selected = value !== "" && value === option.id;
        const locked = value !== "" && !selected;
        const blocked = option.unavailable === true || locked;
        return (
          <div key={option.id}>
            {option.heading ? <p className="mt-3 text-xs font-semibold uppercase tracking-wide text-ink-muted">{option.heading}</p> : null}
          <div
            className={cn(
              "rounded-lg border border-line bg-paper px-3 py-2 text-ink",
              selected && "border-[#f5c518]",
              blocked && "bg-sunk text-ink-muted",
              option.className && !blocked ? option.className : "",
            )}
          >
            <div className="flex items-start justify-between gap-2">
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
                className="block min-w-0 flex-1 bg-transparent text-left text-sm text-inherit disabled:cursor-not-allowed"
              >
                <span className="font-semibold">
                  {option.name}
                  {selected ? " ✓" : ""}
                </span>
                {option.tag ? <span className="ml-2 text-[10px] uppercase tracking-wide">{option.tag}</span> : null}
                {option.summary ? <span className="mt-1 block text-xs text-ink-muted">{option.summary}</span> : null}
              </button>
              {selected ? (
                <button type="button" className="shrink-0 bg-paper text-xs text-ink underline" onClick={onClear}>
                  Change
                </button>
              ) : null}
            </div>
            {option.how ? (
              <details className="mt-1">
                <summary className="cursor-pointer text-xs underline">How it works</summary>
                <p className="mt-1 text-xs">{option.how}</p>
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
    <div>
      <span className="text-sm">{label}</span>
      <button
        type="button"
        aria-expanded={open}
        aria-label={label}
        onClick={onToggle}
        className="mt-1 flex min-h-11 w-full items-center justify-between rounded-lg border border-line bg-paper px-3 text-left text-sm text-ink"
      >
        <span>{valueLabel || placeholder}</span>
        <span aria-hidden>{open ? "▴" : "▾"}</span>
      </button>
      {open ? <div className="mt-1">{children}</div> : null}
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
      <span className="relative mt-1 block">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink">$</span>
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
          className="min-h-11 w-full rounded-lg border border-line bg-paper pl-7 pr-3 text-base text-ink"
        />
      </span>
    </label>
  );
}
