import { useEffect, useRef, useState } from "react";

import { RANGES, type RangeKey } from "@/domain/performance";
import { venueSelectedClass } from "@/lib/venue-style";

/** The range picker shared by the holder's own performance charts. */
const RANGE_WORDS: Record<RangeKey, string> = {
  "15m": "15 minutes",
  "30m": "30 minutes",
  "1h": "1 hour",
  "4h": "4 hours",
  "8h": "8 hours",
  "24h": "24 hours",
  "3d": "3 days",
  "7d": "7 days",
  "30d": "30 days",
  "1y": "1 year",
  all: "all time",
};

/**
 * Range control: a small pill coloured by the holder's active LIVE venue.
 * The visible pill is ~22px; the surrounding label keeps a 32px tap target.
 */
export function RangePill({
  range,
  onChange,
  venue,
}: {
  range: RangeKey;
  onChange: (r: RangeKey) => void;
  venue: "kraken" | "robinhood" | "both" | "none";
}) {
  const live =
    venue === "both" ? " (live on Kraken and Robinhood)" : venue === "kraken" ? " (live on Kraken)" : venue === "robinhood" ? " (live on Robinhood)" : "";
  const look =
    venue === "kraken"
      ? venueSelectedClass("kraken")
      : venue === "robinhood"
        ? venueSelectedClass("robinhood")
        : venue === "both"
          ? "range-pill-both"
          : "bg-paper text-ink";
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  // Close on any click or tap outside the pill and its menu.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const choose = (r: RangeKey) => {
    setOpen(false);
    if (r !== range) onChange(r);
    triggerRef.current?.focus();
  };

  const openMenu = () => {
    setHighlight(RANGES.indexOf(range));
    setOpen(true);
  };

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (open) {
      onMenuKeyDown(e);
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openMenu();
    }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => Math.min(h + 1, RANGES.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, 0));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const next = RANGES[highlight];
      if (next) choose(next);
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative inline-flex min-h-8 items-center bg-transparent" data-venue={venue}>
      <button
        ref={triggerRef}
        id="perf-range"
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Time range, ${RANGE_WORDS[range]}${live}`}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onTriggerKeyDown}
        className={`range-pill-control stencil h-[22px] rounded-full border-2 border-line py-0 pl-2.5 pr-5 text-[10px] leading-none transition-none [background-clip:padding-box] ${look}`}
      >
        {range === "all" ? "All" : range.toUpperCase()}
      </button>
      <svg
        aria-hidden
        viewBox="0 0 8 10"
        className={`pointer-events-none absolute right-2 h-[7px] w-[6px] transition-transform duration-150 ${open ? "rotate-180" : ""}`}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M1 4l3-3 3 3M1 6l3 3 3-3" />
      </svg>
      {open && (
        <ul
          ref={listRef}
          role="listbox"
          aria-label="Time range"
          tabIndex={-1}
          onKeyDown={onMenuKeyDown}
          className="range-pill-menu absolute right-0 top-[calc(100%+4px)] z-50 m-0 min-w-[7rem] list-none border-2 border-line bg-paper p-1 hard-sm"
        >
          {RANGES.map((r, i) => (
            <li key={r} role="none">
              <button
                type="button"
                role="option"
                aria-selected={r === range}
                tabIndex={-1}
                onClick={() => choose(r)}
                onMouseEnter={() => setHighlight(i)}
                className={`stencil flex w-full items-center justify-between gap-2 border-2 px-2 py-1 text-[10px] leading-none ${
                  i === highlight ? "border-line bg-sunk" : "border-transparent"
                } ${r === range ? "text-ink" : "text-ink-muted"}`}
              >
                <span>{RANGE_WORDS[r]}</span>
                {r === range && (
                  <svg aria-hidden viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M1.5 5.5l2.5 2.5 4.5-5.5" />
                  </svg>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
