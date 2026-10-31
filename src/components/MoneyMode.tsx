import { cn } from "@/lib/utils";

/** Every amount says which money it is. */
export function MoneyMode({ mode, className }: { mode: "paper" | "live"; className?: string }) {
  return (
    <span
      className={cn(
        "stencil inline-block border-2 border-line px-1.5 py-0.5 text-[10px]",
        mode === "live" ? "accent-fill" : "border-dashed bg-sunk text-ink-muted",
        className,
      )}
    >
      {mode === "live" ? "LIVE · real funds" : "PAPER"}
    </span>
  );
}
