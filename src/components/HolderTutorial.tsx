import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeft, ArrowRight, UserRoundPlus, ListChecks, Microscope, FlaskConical, Clock3, ChartNoAxesCombined } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/auth";
import { readTutorialProgress, saveTutorialProgress } from "@/lib/holder-tutorial.functions";
import { TUTORIAL_FRAMES, tutorialStep, type TutorialMode } from "@/domain/holder-tutorial";
import paperImage from "@/assets/tutorial-paper.jpg";
import liveImage from "@/assets/tutorial-live.jpg";
import { Link } from "@tanstack/react-router";
import { HOLDER_BADGES } from "@/domain/holder-policy";

const TutorialContext = createContext<(mode: TutorialMode) => void>(() => {});
export const useTutorial = () => useContext(TutorialContext);
const ICONS = { hire: UserRoundPlus, choose: ListChecks, research: Microscope, paper: FlaskConical, wait: Clock3, result: ChartNoAxesCombined };

export function HolderTutorialProvider({ children }: { children: ReactNode }) {
  const { user, ready } = useAuth();
  const read = useServerFn(readTutorialProgress);
  const save = useServerFn(saveTutorialProgress);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["holder-tutorial", user?.id], queryFn: () => read(), enabled: ready && !!user });
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<TutorialMode>("paper");
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const offered = useRef<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const currentUser = useRef(user?.id);
  currentUser.current = user?.id;
  useEffect(() => {
    if (!user) { offered.current = null; setOpen(false); return; }
    if (!q.isSuccess || offered.current === user.id) return;
    offered.current = user.id;
    if (!q.data?.dismissed_at) {
      setMode(q.data?.mode === "live" ? "live" : "paper");
      setStep(tutorialStep(q.data?.step ?? 0));
      setOpen(true);
    }
  }, [user, q.isSuccess, q.data]);
  function persist(nextMode: TutorialMode, nextStep: number, dismissed: boolean) {
    if (!user) return;
    const ownerId = user.id;
    queue.current = queue.current.catch(() => {}).then(() => currentUser.current === ownerId ? save({ data: { mode: nextMode, step: nextStep, dismissed } }) : undefined).then(() => qc.invalidateQueries({ queryKey: ["holder-tutorial", ownerId] })).catch(() => setError("Progress could not be saved. You can reopen this tutorial from Help Desk."));
  }
  function launch(nextMode: TutorialMode) { setMode(nextMode); setStep(0); setError(""); setOpen(true); }
  function close() { setOpen(false); persist(mode, step, true); }
  function move(next: number) { const value = tutorialStep(next); setStep(value); persist(mode, value, false); }
  const frame = TUTORIAL_FRAMES[mode][step];
  if (!frame) return children;
  const Icon = ICONS[frame.icon];
  return <TutorialContext.Provider value={launch}>
    {children}
    <Dialog open={open} onOpenChange={(value) => { if (!value) close(); }}>
      <DialogContent className="z-[90] max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-xl gap-0 overflow-y-auto rounded-none border-2 border-line bg-paper p-0">
        <div className="border-b-2 border-line p-4 pr-10">
          <DialogTitle className="text-left text-lg">Tutorial {mode === "paper" ? "paper trade" : "live"}</DialogTitle>
          <DialogDescription className="mt-1 text-left font-mono text-xs">{mode === "paper" ? "PAPER · simulated funds" : "LIVE · real funds"} · {step + 1} / {TUTORIAL_FRAMES[mode].length}</DialogDescription>
        </div>
        <div className="flex gap-2 border-b-2 border-line-soft p-3" role="group" aria-label="Tutorial trading mode">
          {(["paper", "live"] as const).map((value) => <Button key={value} variant="outline" aria-pressed={mode === value} className={`min-h-11 rounded-none border-2 font-mono text-xs ${mode === value ? "bg-lime text-ink" : "bg-paper"}`} onClick={() => { setMode(value); setStep(0); persist(value, 0, false); }}>{value === "paper" ? "Paper trade" : "Live"}</Button>)}
        </div>
        <img src={mode === "paper" ? paperImage : liveImage} loading="lazy" width={1152} height={576} alt="A digital office worker with a paper ledger or security device" className="aspect-[2/1] w-full object-cover" />
        <div className="min-h-48 border-t-2 border-line p-4" aria-live="polite">
          <div className="flex items-center gap-3"><Icon className="size-7 shrink-0 text-ink" /><h2 className="text-xl">{frame.title}</h2></div>
          <p className="mt-3 border-l-4 border-line-soft pl-3 font-mono text-xs text-ink-muted">{frame.location}</p>
          <p className="mt-3 text-sm leading-relaxed">{frame.text}</p>
          <p className="stencil mt-3">{HOLDER_BADGES[mode]}</p>
          <Link to={mode === "paper" ? "/tutorial/paper" : "/tutorial/live"} className="mt-3 block font-mono text-xs underline" onClick={close}>Read all six steps</Link>
          {error && <p role="alert" className="mt-2 font-mono text-xs text-tie">{error}</p>}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t-2 border-line p-3">
          <Button variant="ghost" className="min-h-11 rounded-none font-mono text-xs" onClick={close}>Skip</Button>
          <div className="flex gap-2"><Button variant="outline" className="min-h-11 rounded-none border-2" disabled={step === 0} onClick={() => move(step - 1)}><ArrowLeft />Back</Button><Button className="min-h-11 rounded-none border-2 border-line bg-lime text-ink" onClick={() => step === 5 ? close() : move(step + 1)}>{step === 5 ? "Finish" : "Next"}<ArrowRight /></Button></div>
        </div>
      </DialogContent>
    </Dialog>
  </TutorialContext.Provider>;
}