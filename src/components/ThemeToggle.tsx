import { Moon, Sun } from "lucide-react";

import { setTheme, useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** The light/dark switch in the header. */
export function ThemeToggle({ className }: { className?: string }) {
  const theme = useTheme();
  const next = theme === "dark" ? "light" : "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={cn(
        "flex h-[34px] w-[34px] items-center justify-center border-2 border-line bg-paper text-ink sm:h-[38px] sm:w-[38px]",
        className,
      )}
    >
      {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
    </button>
  );
}
