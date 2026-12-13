import { liveTradingStatusCopy } from "@/domain/live-status-copy";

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
  live: [
    { title: "Connect your venue", location: "Kraken or Robinhood", text: "Sign in with your holder wallet and connect a supported trading account. Never share a recovery phrase. TEMP Agency has no withdrawal or transfer path.", icon: "hire" },
    { title: "Confirm real balances", location: "Go live → Real balance confirmation", text: "Read the venue's actual balance, available funds and read time. Unknown or incomplete values cannot be confirmed. PAPER funds never count as real funds.", icon: "choose" },
    { title: "Check qualification", location: "Admin: Risk settings & daily review", text: "Live requires a recorded Floor Trader unlock or an Analyst-or-higher override, plus an Analyst-or-higher agent held now. Interns never trade. An override pauses that agent's rank climb. Paper qualification never grants live approval.", icon: "research" },
    { title: "Review Go live", location: "Strategy → Go live: real money", text: `Review holder approval, location, route limits, balances and the kill switch. ${liveTradingStatusCopy("Live trading remains inactive in this preview.")} Selling all NFTs clears the live unlock; buying again never restores rank or points.`, icon: "paper" },
    { title: "Understand Automatic", location: "Trading controls", text: "Automatic is opt-in and needs per-trade and daily caps. The Go live agreement enables it together with the strategy and schedule. Orders still pass all execution checks.", icon: "wait" },
    { title: "Stay in control", location: "Home → Pause / Stop", text: "Pause prevents new entries. Stop also cancels app entry orders. Existing positions keep their protective exits. Follow LIVE · real funds in your work record.", icon: "result" },
  ],
} as const;