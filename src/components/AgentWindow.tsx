import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";

import { AGENTS_PER_WINDOW, parseJump, windowScrolls } from "@/domain/agent-window";
import { cn } from "@/lib/utils";

/**
 * The one window for every list of TEMPs or agents. It frames ten at a time
 * (never taller than the screen) and scrolls the rest inside itself. Each item
 * the caller renders carries data-agent-id so the window can measure and jump.
 */
export function AgentWindow({
  ids,
  label,
  children,
  className,
  onJump,
  jump: jumpShown = true,
}: {
  ids: readonly number[];
  label: string;
  children: ReactNode;
  className?: string;
  onJump?: (id: number) => void;
  /** Off where the page already has its own number search. */
  jump?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const inputId = useId();
  const [max, setMax] = useState<number | null>(null);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const scrolls = windowScrolls(ids.length);
  const key = ids.join(",");

  useEffect(() => {
    const el = box.current;
    if (!el || !scrolls) {
      setMax(null);
      return;
    }
    const measure = () => {
      const items = el.querySelectorAll<HTMLElement>("[data-agent-id]");
      const last = items[AGENTS_PER_WINDOW - 1];
      if (!last) return setMax(null);
      const lastTop = last.getBoundingClientRect().top;
      let next: HTMLElement | null = null;
      for (let i = AGENTS_PER_WINDOW; i < items.length; i++) {
        const item = items[i];
        if (item && item.getBoundingClientRect().top > lastTop + 1) {
          next = item;
          break;
        }
      }
      if (!next) return setMax(null);
      const framed = next.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 4;
      setMax(Math.round(Math.min(framed, window.innerHeight * 0.8)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [scrolls, key]);

  function jump(e: FormEvent) {
    e.preventDefault();
    const parsed = parseJump(text, ids);
    if (!parsed.ok) return setProblem(parsed.reason);
    setProblem(null);
    const el = box.current;
    const target = el?.querySelector<HTMLElement>(`[data-agent-id="${parsed.id}"]`);
    if (el && target) {
      el.scrollTop += target.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
      target.focus({ preventScroll: true });
    }
    onJump?.(parsed.id);
  }

  return (
    <div className={className}>
      {scrolls && jumpShown && (
        <form onSubmit={jump} className="mb-2 flex flex-wrap items-end gap-2">
          <div>
            <label htmlFor={inputId} className="stencil block text-[10px]">Jump to TEMP #</label>
            <input
              id={inputId}
              inputMode="numeric"
              autoComplete="off"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="1743"
              className="mt-1 min-h-11 w-28 border-2 border-line bg-paper px-2 font-mono text-xs text-ink"
            />
          </div>
          <button type="submit" className="stencil min-h-11 border-2 border-line bg-paper px-3 text-[11px] text-ink">Go</button>
          <p className="basis-full font-mono text-[11px] text-ink-muted sm:basis-auto sm:pb-3">
            {ids.length} in this list, up to {AGENTS_PER_WINDOW} at a time. Scroll inside the box for the rest.
          </p>
          {problem && <p role="alert" className="basis-full text-sm text-tie">{problem}</p>}
        </form>
      )}
      <div
        ref={box}
        role="region"
        aria-label={label}
        tabIndex={scrolls ? 0 : undefined}
        style={max !== null ? { maxHeight: max } : undefined}
        className={cn(scrolls && "overflow-y-auto overscroll-contain border-2 border-line bg-sunk p-2")}
      >
        {children}
      </div>
    </div>
  );
}
