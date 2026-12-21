import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Bell } from "lucide-react";
import { Button } from "@/components/ui/button";
import { LIVE_WALKTHROUGH } from "@/domain/live-walkthrough";

export function LiveTradingWalkthrough() {
  const [step, setStep] = useState(0);
  const [finished, setFinished] = useState(false);
  const frame = LIVE_WALKTHROUGH[step];
  if (!frame) return null;
  return <section aria-label="Live autonomous trading walkthrough" className="mt-4 border-2 border-line bg-paper">
    <div className="flex items-center gap-2 border-b-2 border-line bg-ink p-3 text-paper">
      <Bell className="size-4 shrink-0" aria-hidden="true" />
      <p className="stencil text-xs">LIVE · real funds · Instruction only</p>
    </div>
    <div className="p-4" aria-live="polite" aria-atomic="true">
      <p className="stencil text-xs text-ink-muted">Step {step + 1} of {LIVE_WALKTHROUGH.length}</p>
      <h2 className="mt-2 text-xl">{frame.title}</h2>
      <p className="mt-2 border-l-4 border-line-soft pl-3 font-mono text-xs text-ink-muted">{frame.location}</p>
      <p className="mt-3 text-sm leading-relaxed">{frame.text}</p>
      <div className="mt-3 border-2 border-line p-3">
        <p className="stencil text-xs">Your action</p>
        <p className="mt-1 text-sm">{frame.action}</p>
      </div>
      <div className="mt-3 border-2 border-line-soft bg-background p-3">
        <p className="flex items-center gap-2 font-mono text-xs font-semibold"><span aria-hidden="true" className="inline-block size-3 shrink-0 rotate-45 border-2 border-line" />{frame.gate}</p>
        <p className="mt-2 text-xs leading-relaxed"><strong>If not:</strong> {frame.blocked}</p>
      </div>
      <Link to={frame.link} className="mt-3 inline-flex min-h-11 items-center font-mono text-xs underline">{frame.linkLabel}</Link>
      {finished && <p role="status" className="mt-2 border-2 border-line bg-lime p-3 text-sm text-ink">Walkthrough complete. Nothing was enabled or traded. Check your actual saved settings before using real funds.</p>}
    </div>
    <div className="flex items-center justify-between gap-2 border-t-2 border-line p-3">
      <Button variant="outline" className="min-h-11 rounded-none" disabled={step === 0} onClick={() => { setFinished(false); setStep(step - 1); }}><ArrowLeft aria-hidden="true" />Back</Button>
      {finished ? <Button variant="outline" className="min-h-11 rounded-none" onClick={() => { setStep(0); setFinished(false); }}>Start again</Button> : <Button className="min-h-11 rounded-none border-2 border-line bg-lime text-ink" onClick={() => step === LIVE_WALKTHROUGH.length - 1 ? setFinished(true) : setStep(step + 1)}>{step === LIVE_WALKTHROUGH.length - 1 ? "Finish" : "Next"}<ArrowRight aria-hidden="true" /></Button>}
    </div>
    <p className="border-t-2 border-line-soft p-3 font-mono text-[11px] text-ink-muted">Next means read the next instruction, not check passed. This is not a trading notification or a live readiness assessment.</p>
  </section>;
}
