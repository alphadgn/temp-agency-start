import { Button } from "@/components/ui/button";
import { setDisplay, useDisplay } from "@/lib/display";

export function DisplayControl() {
  const display = useDisplay();
  return (
    <div className="display-control">
      <span className="stencil text-ink-muted" id="display-label">Display</span>
      <div className="display-segments" role="group" aria-labelledby="display-label">
        {(["classic", "smooth"] as const).map((mode) => (
          <Button key={mode} variant="ghost" aria-pressed={display === mode}
            onClick={() => setDisplay(mode)} className="display-segment stencil">
            {mode === "classic" ? "Classic" : "Smooth"}
          </Button>
        ))}
      </div>
    </div>
  );
}