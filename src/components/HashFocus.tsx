import { useEffect, useRef } from "react";
import { hashTarget } from "@/domain/notification-routing";

const FOCUS_EVENT = "temp:hash-focus";
const CLEAR_EVENT = "temp:hash-clear";
const HIGHLIGHT = ["notification-highlight"] as const;
let activeMountCount = 0;

export function focusHashTarget(hash: string, persistent = false): void {
  if (typeof window === "undefined" || !hash) return;
  window.dispatchEvent(new CustomEvent(FOCUS_EVENT, { detail: { hash, persistent } }));
}

export function clearHashFocus(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(CLEAR_EVENT));
}

/**
 * Scrolls to the notification's target once it renders and highlights it.
 * Persistent highlights (from an open notification) stay lit until cleared.
 */
export function HashFocus() {
  const highlightedRef = useRef<HTMLElement | null>(null);
  const timerRef = useRef<number | null>(null);
  const pollRef = useRef<number | null>(null);
  const observerRef = useRef<MutationObserver | null>(null);

  useEffect(() => {
    if (activeMountCount > 0) return;
    activeMountCount++;

    const clearCurrent = () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (highlightedRef.current) {
        highlightedRef.current.classList.remove(...HIGHLIGHT);
        highlightedRef.current = null;
      }
    };

    const runFocus = (hash: string, persistent: boolean) => {
      clearCurrent();
      if (!hash) return;
      let tries = 0;
      const { id, fallback } = hashTarget(hash);
      const find = (): HTMLElement | null => {
        if (hash === "#suggestions") {
          const actionable = document.querySelector<HTMLElement>("[data-actionable-suggestion]");
          if (actionable) return actionable;
        }
        return document.getElementById(id) ?? (tries > 15 && fallback ? document.getElementById(fallback) : null);
      };
      const apply = (el: HTMLElement) => {
        highlightedRef.current?.classList.remove(...HIGHLIGHT);
        el.classList.add(...HIGHLIGHT);
        highlightedRef.current = el;
        // Centering a tall market panel hides its title above the viewport.
        const header = document.querySelector<HTMLElement>("[data-site-header]");
        const offset = Math.max(96, header?.getBoundingClientRect().bottom ?? 0) + 16;
        window.scrollTo({
          top: Math.max(0, window.scrollY + el.getBoundingClientRect().top - offset),
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        });
        if (!persistent) {
          timerRef.current = window.setTimeout(() => {
            el.classList.remove(...HIGHLIGHT);
            if (highlightedRef.current === el) highlightedRef.current = null;
          }, 4000);
        }
      };
      if (persistent) {
        // Data arriving after navigation can replace the loading section.
        // Transfer focus to the real section rather than a detached element.
        observerRef.current = new MutationObserver(() => {
          const el = find();
          if (el && el !== highlightedRef.current) apply(el);
        });
        observerRef.current.observe(document.body, { childList: true, subtree: true });
      }
      const immediate = find();
      if (immediate) {
        apply(immediate);
        return;
      }
      pollRef.current = window.setInterval(() => {
        tries++;
        const el = find();
        if (el || tries > 30) {
          if (pollRef.current !== null) {
            window.clearInterval(pollRef.current);
            pollRef.current = null;
          }
          if (el) apply(el);
        }
      }, 150);
    };

    if (window.location.hash) runFocus(window.location.hash, false);
    const onHash = () => runFocus(window.location.hash, false);
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent<{ hash?: string; persistent?: boolean }>).detail;
      if (detail?.hash) runFocus(detail.hash, detail.persistent === true);
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener(FOCUS_EVENT, onCustom);
    window.addEventListener(CLEAR_EVENT, clearCurrent);
    return () => {
      activeMountCount = Math.max(0, activeMountCount - 1);
      clearCurrent();
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener(FOCUS_EVENT, onCustom);
      window.removeEventListener(CLEAR_EVENT, clearCurrent);
    };
  }, []);

  return null;
}
