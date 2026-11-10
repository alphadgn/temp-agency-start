import { useEffect } from "react";
import { hashTarget } from "@/domain/notification-routing";

/**
 * Scrolls to the notification's target once it renders and highlights it.
 * #suggestions finds the first actionable suggestion on the page.
 */
export function HashFocus() {
  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) return;
    let tries = 0;
    const find = (): HTMLElement | null => {
      if (hash === "#suggestions") return document.querySelector<HTMLElement>("[data-actionable-suggestion]");
      const { id, fallback } = hashTarget(hash);
      return document.getElementById(id) ?? (tries > 20 && fallback ? document.getElementById(fallback) : null);
    };
    const t = window.setInterval(() => {
      tries++;
      const el = find();
      if (el || tries > 30) {
        window.clearInterval(t);
        if (!el) return;
        el.scrollIntoView({ block: "center", behavior: "smooth" });
        el.classList.add("ring-4", "ring-lime", "ring-offset-2");
        window.setTimeout(() => el.classList.remove("ring-4", "ring-lime", "ring-offset-2"), 4000);
      }
    }, 200);
    return () => window.clearInterval(t);
  }, []);
  return null;
}
