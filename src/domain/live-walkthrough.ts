import { liveTradingStatusCopy } from "@/domain/live-status-copy";

/** Educational instructions only; these steps do not evaluate or grant trading authority. */
export const LIVE_WALKTHROUGH = [
  {
    title: "Hire your TEMP", location: "TEMPs → Your TEMPs → Hire", icon: "hire",
    text: "Sign in with your holder wallet and hire a TEMP you currently own. Live entries require a currently held Analyst-or-higher agent plus a recorded Floor Trader unlock or an approved Analyst override. Interns research and train only.",
    action: "Select your TEMP and complete hiring. Check its current eligibility before continuing.",
    gate: "Held and eligible?", blocked: "An unheld or Intern TEMP cannot place live entries. Finish training or resolve the eligibility requirement.",
    link: "/hire", linkLabel: "Open hiring",
  },
  {
    title: "Register and activate", location: "Agency → Agent Registration", icon: "choose",
    text: "Choose the same TEMP, register its agent identity, complete setup and activate it. Registration is the one wallet transaction allowed for the agent. Registration and activation do not grant trading authority.",
    action: "Confirm the existing transaction before trying again. If you already registered, do not pay for another registration.",
    gate: "Registered and active?", blocked: "An inactive registered agent cannot be commissioned. Complete setup and activation first.",
    link: "/agent-registration", linkLabel: "Open Agent Registration",
  },
  {
    title: "Commission your agent", location: "Trading Configuration → Agent Authorization → Registered agents", icon: "research",
    text: "An agent has zero trading authority unless commissioned by the owner in Trading Configuration. Turn On the trading commission for the correct TEMP. Each commission switch saves immediately; activating an agent alone is not enough.",
    action: "Choose Autonomous Execution and only the required permissions. Turn your registered agent’s commission On.",
    gate: "Commission switched On?", blocked: "An uncommissioned registered agent is refused automatic live buys. Suspension or a change of holder removes the commission.",
    link: "/live-trading", linkLabel: "Open Trading Configuration",
  },
  {
    title: "Set strategy and risk limits", location: "Strategy → saved strategy; Trading Configuration → execution and risk", icon: "paper",
    text: "Save and arm the intended account strategy. In Trading Configuration choose Live, an available asset class and one supported provider. Connect that venue and review Trade Execution Preferences and Risk Management.",
    action: "Set per-trade and daily caps, the required protective stops and capital limits. Save configuration after reviewing all sections.",
    gate: "Strategy and limits ready?", blocked: "Missing caps, stops, permissions, an armed strategy or a usable venue connection prevent autonomous live entries.",
    link: "/live-trading", linkLabel: "Review configuration and limits",
  },
  {
    title: "Complete live activation", location: "Trading Configuration → Live Trading Activation", icon: "wait",
    text: `${liveTradingStatusCopy("Live trading remains inactive.")} Read real venue balances and complete any required balance confirmation and approval. Review all 12 activation checks. Save your configuration and use Activate Live Trading only when the app permits it. Paper qualification never grants live authority.`,
    action: "Resolve each failed or unreadable check on its actual screen. PAPER funds never satisfy real-funds checks.",
    gate: "Live activation allowed?", blocked: "Live remains unavailable until its checks pass. A tutorial step cannot activate live or bypass a failed check.",
    link: "/live-trading", linkLabel: "Review live activation",
  },
  {
    title: "Set Running and Automatic", location: "Header → Trading controls", icon: "result",
    text: "Open the header trading button and confirm Running and Automatic. Automatic is opt-in. Every entry still passes the Risk Supervisor, fresh funds and price checks, your caps and the 15-Step Safety Gate. A valid setup is required; completing these steps does not guarantee an order.",
    action: "Check the saved state, then read LIVE · real funds results in your work record. Never enable trading with money you cannot afford to lose.",
    gate: "Running and Automatic?", blocked: "Manual waits for your approval. Pause blocks new entries; Stop also cancels app entry orders. Existing positions retain protective exits.",
    link: "/performance", linkLabel: "Open the work record",
  },
] as const;
