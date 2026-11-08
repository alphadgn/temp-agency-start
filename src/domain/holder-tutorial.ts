export type TutorialMode = "paper" | "live";
export type TutorialProgress = { mode: TutorialMode; step: number; dismissed: boolean };
export function tutorialStep(step: number) { return Math.max(0, Math.min(5, Math.trunc(Number.isFinite(step) ? step : 0))); }
export function shouldOfferTutorial(progress: TutorialProgress | null) { return progress === null || !progress.dismissed; }
export const TUTORIAL_FRAMES = {
  paper: [
    { title: "Hire your TEMP", location: "Home → Hire another", text: "Connect your holder wallet, open Hire and choose a TEMP you own. Its work record belongs to you.", icon: "hire" },
    { title: "Choose a strategy", location: "Strategy → Kraken CLI → Crypto", text: "Review entry rules, stops and limits. Choose one strategy for your TEMP's cycle. PAPER uses simulated funds, not your venue balance.", icon: "choose" },
    { title: "Review the opportunity", location: "Daily risk review & updates", text: "Read Research, Fact-check and QC. Missing evidence is shown as waiting or blocked. A recorded check is not a promise of profit.", icon: "research" },
    { title: "Choose Trade paper", location: "Daily risk review → Suggestion", text: "Choose a matching paper research agent and confirm the separate paper copy. A review copy uses $250 from the paper reserve and $10 per trade. Live settings stay unchanged.", icon: "paper" },
    { title: "Wait for an entry", location: "Strategy → Paper research", text: "The research agent waits for actual market conditions. Accepting a suggestion is not a fill. The record shows entries, exits and fees when they occur.", icon: "wait" },
    { title: "Read the result", location: "Home → My Agent's Performance", text: "Check your agent's open trade or latest completed trade. Daily risk review shows the suggestion's paper progress; Employment Record keeps the full history.", icon: "result" },
  ],
  live: [
    { title: "Connect your venue", location: "Kraken or Robinhood", text: "Sign in with your holder wallet and connect a supported trading account. Never share a recovery phrase. TEMP Agency has no withdrawal or transfer path.", icon: "hire" },
    { title: "Confirm real balances", location: "Go live → Real balance confirmation", text: "Read the venue's actual balance, available funds and read time. Unknown or incomplete values cannot be confirmed. PAPER funds never count as real funds.", icon: "choose" },
    { title: "Check qualification", location: "Daily risk review & updates", text: "Review the exact configuration, paper evidence and risk limits. An unqualified suggestion cannot go live. Some strategies and venues remain paper only.", icon: "research" },
    { title: "Review Go live", location: "Strategy → Go live: real money", text: "The existing confirmation checks the venue, posted TEMP, stops, limits and available funds. Nothing changes until you accept. Read every agreement before proceeding.", icon: "paper" },
    { title: "Understand Automatic", location: "Trading controls", text: "Automatic is opt-in and needs per-trade and daily caps. The Go live agreement enables it together with the strategy and schedule. Orders still pass all execution checks.", icon: "wait" },
    { title: "Stay in control", location: "Home → Pause / Stop", text: "Pause prevents new entries. Stop also cancels app entry orders. Existing positions keep their protective exits. Follow LIVE · real funds in your work record.", icon: "result" },
  ],
} as const;