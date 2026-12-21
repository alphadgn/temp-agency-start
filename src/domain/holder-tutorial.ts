import { LIVE_WALKTHROUGH } from "@/domain/live-walkthrough";

export type TutorialMode = "paper" | "live";
export type TutorialProgress = { mode: TutorialMode; step: number; dismissed: boolean };
export function tutorialStep(step: number) { return Math.max(0, Math.min(5, Math.trunc(Number.isFinite(step) ? step : 0))); }
export function shouldOfferTutorial(progress: TutorialProgress | null) { return progress === null || !progress.dismissed; }
export const TUTORIAL_FRAMES = {
  paper: [
    { title: "Hire your TEMP", location: "Home → Hire another", text: "Hold at least one TEMP across your linked wallets. Interns research and train only. Paper entries need an Analyst-or-higher agent held now; ranks come from work quality, never profit.", icon: "hire" },
    { title: "Choose your strategy", location: "Strategy → User data", text: "Save entry rules, stops and limits to your account. Strategies and trades belong to you, not an NFT. PAPER starts with $10,000, separate from real venue funds.", icon: "choose" },
    { title: "Review the opportunity", location: "Admin: Risk settings & daily review", text: "Read Research, Fact-check and QC. Missing evidence is shown as waiting or blocked. A recorded check is not a promise of profit.", icon: "research" },
    { title: "Choose Trade paper", location: "Admin: Risk settings & daily review → Suggestion", text: "Review the exact configuration and its qualification checks before the paper trade decision. A holder with a current Analyst-or-higher level agent can paper trade without a live unlock.", icon: "paper" },
    { title: "Wait for an entry", location: "Strategy → Paper research", text: "The research agent waits for actual market conditions. Accepting a suggestion is not a fill. The record shows entries, exits and fees when they occur.", icon: "wait" },
    { title: "Read the result", location: "Home → Performance", text: "A completed trade earning at least $5 net after fees scores 100 account points, at most 20 paper closes per New York day. Agents earn no trade XP. Slots equal your NFT count; forced zero-holdings closes never score.", icon: "result" },
  ],
  live: LIVE_WALKTHROUGH,
} as const;