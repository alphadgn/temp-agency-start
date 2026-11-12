import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { saveTutorialProgress } from "@/lib/holder-tutorial.functions";
import { TUTORIAL_FRAMES, type TutorialMode } from "@/domain/holder-tutorial";
import { HOLDER_BADGES } from "@/domain/holder-policy";
import { Button } from "@/components/ui/button";
import { SectionTabs } from "@/components/SectionTabs";
import paperImage from "@/assets/tutorial-paper.jpg";
import liveImage from "@/assets/tutorial-live.jpg";

export function TutorialPage({ mode }: { mode: TutorialMode }) {
  const { user } = useAuth();
  const save = useServerFn(saveTutorialProgress);
  const [message, setMessage] = useState("");
  async function mark(step: number) {
    if (!user) return;
    try { await save({ data: { mode, step, dismissed: step === 5 } }); setMessage("Progress saved."); }
    catch { setMessage("Progress could not be saved."); }
  }
  return <main className="mx-auto max-w-4xl px-4 py-6">
    <SectionTabs section="how" />
    <nav aria-label="Trading tutorials" className="mb-5 flex gap-4 font-mono text-xs"><Link to="/tutorial/paper" className="underline" aria-current={mode === "paper" ? "page" : undefined}>Tutorial paper trade</Link><Link to="/tutorial/live" className="underline" aria-current={mode === "live" ? "page" : undefined}>Tutorial live</Link></nav>
    <h1 className="text-2xl">{mode === "paper" ? "Tutorial paper trade" : "Tutorial live"}</h1>
    <p className="stencil mt-2">{HOLDER_BADGES[mode]}</p>
    <img src={mode === "paper" ? paperImage : liveImage} alt="TEMP Agency worker and trading work record" width={1152} height={576} className="mt-4 aspect-[2/1] w-full object-cover" />
    {TUTORIAL_FRAMES[mode].map((frame, i) => <section key={frame.title} className="border-b-2 border-line-soft py-6">
      <p className="stencil text-ink-muted">{i + 1} / 6 · {HOLDER_BADGES[mode]}</p><h2 className="mt-2 text-xl">{frame.title}</h2><p className="mt-2 font-mono text-xs text-ink-muted">{frame.location}</p><p className="mt-3 text-sm leading-relaxed">{frame.text}</p>
      {user && <Button variant="outline" className="mt-3 rounded-none" onClick={() => void mark(i)}>Mark step read</Button>}
    </section>)}
    {message && <p role="status" className="mt-4 font-mono text-xs">{message}</p>}
  </main>;
}