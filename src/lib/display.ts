import { useSyncExternalStore } from "react";

export type Display = "classic" | "smooth";
export const DISPLAY_KEY = "temp-display";
export function normalizeDisplay(value: unknown): Display {
  return value === "smooth" ? "smooth" : "classic";
}
export const DISPLAY_BOOT_SCRIPT = `(function(){var d="classic";try{d=localStorage.getItem("${DISPLAY_KEY}")==="smooth"?"smooth":"classic";}catch(e){}document.documentElement.dataset.display=d;})();`;
const listeners = new Set<() => void>();
function current(): Display {
  return normalizeDisplay(document.documentElement.dataset["display"]);
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key !== DISPLAY_KEY && event.key !== null) return;
    document.documentElement.dataset["display"] = normalizeDisplay(event.newValue);
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}
export function setDisplay(display: Display) {
  document.documentElement.dataset["display"] = display;
  try { localStorage.setItem(DISPLAY_KEY, display); } catch { /* Device storage may be unavailable. */ }
  for (const listener of listeners) listener();
}
export function useDisplay(): Display {
  return useSyncExternalStore(subscribe, current, () => "classic");
}