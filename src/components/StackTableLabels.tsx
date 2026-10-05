import { useEffect } from "react";

/**
 * Copies each column heading onto its cells (data-label) for tables marked
 * `stack-sm`, so the phone card layout can show which value is which.
 * Presentation only: it reads headings and sets one attribute.
 */
export function StackTableLabels() {
  useEffect(() => {
    let frame = 0;
    const apply = () => {
      frame = 0;
      document.querySelectorAll<HTMLTableElement>("table.stack-sm").forEach((table) => {
        const heads = Array.from(table.querySelectorAll("thead th")).map((th) => th.textContent?.trim() ?? "");
        table.querySelectorAll("tbody tr").forEach((tr) => {
          let col = 0;
          Array.from(tr.children).forEach((cell) => {
            const label = heads[col] ?? "";
            if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
            col += (cell as HTMLTableCellElement).colSpan || 1;
          });
        });
      });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(apply);
    };
    apply();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
