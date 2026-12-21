/**
 * The Trading Roadmap: 15 stages in three phases, a personal checklist per
 * stage and a system readiness label per stage. Guide only. Pure data and
 * arithmetic: nothing here reads or changes a strategy, an order, a venue or
 * a permission, and a tick never changes a readiness label.
 */

import { BELL_SCAN_CADENCE_LABEL } from "@/domain/bell-scans";

/** The architecture and implementation audit the readiness labels come from. Not a live system test. */
export const ROADMAP_AUDIT_DATE = "2026-12-13";
export const ROADMAP_AUDIT_LABEL = "13 December 2026";

export type Readiness = "verified" | "partial" | "blocked" | "not_verified";
export type Progress = "not_started" | "in_progress" | "completed";
export type PhaseId = "prepare" | "paper" | "live";

export const READINESS_LABEL: Record<Readiness, string> = {
  verified: "VERIFIED",
  partial: "PARTIAL",
  blocked: "BLOCKED",
  not_verified: "NOT VERIFIED",
};
export const PROGRESS_LABEL: Record<Progress, string> = {
  not_started: "NOT STARTED",
  in_progress: "IN PROGRESS",
  completed: "COMPLETED",
};

export interface Phase {
  readonly id: PhaseId;
  readonly number: 1 | 2 | 3;
  readonly title: string;
  readonly summary: string;
}

export const PHASES: readonly Phase[] = [
  {
    id: "prepare",
    number: 1,
    title: "Prepare",
    summary:
      "Set up the account, the research, the strategies and the risk limits before anything is armed.",
  },
  {
    id: "paper",
    number: 2,
    title: "Autonomous paper trading",
    summary:
      "The paper qualification path. Simulated fills from real quotes, no venue orders, no real funds.",
  },
  {
    id: "live",
    number: 3,
    title: "Autonomous live trading",
    summary: "Real funds. Gated, and authorized separately from paper.",
  },
];

export const PAPER_TO_LIVE_WARNING =
  "Completing the paper-trading pathway does not automatically authorize live trading.";
export const LIVE_PRINCIPLE = "PAPER QUALIFICATION DOES NOT AUTOMATICALLY AUTHORIZE LIVE TRADING.";

/** Existing routes only. A destination that needs a staff role says so. */
export type RoadmapPath =
  | "/profile"
  | "/hire"
  | "/hires"
  | "/agency"
  | "/floor"
  | "/think-tank-reports"
  | "/strategy/signals"
  | "/strategy"
  | "/live-trading"
  | "/risk"
  | "/admin/risk-review"
  | "/performance"
  | "/dashboard";

export interface Destination {
  readonly label: string;
  readonly to: RoadmapPath;
  readonly hash?: string;
  readonly note?: string;
  /** Shown as a link only to admin and super_admin. */
  readonly adminOnly?: boolean;
}

export interface ChecklistItem {
  readonly key: string;
  readonly label: string;
  /** Cannot be ticked until the stage's system readiness is VERIFIED. */
  readonly requiresVerified?: boolean;
}

export interface Finding {
  readonly label: string;
  readonly status: Readiness;
  readonly incomplete: string;
  readonly why: string;
  readonly next: string;
  readonly owner: "user" | "engineering";
  /** Where the label comes from. */
  readonly source: "audit" | "repository";
}

export interface StepGroup {
  readonly title: string;
  readonly steps: readonly string[];
}

export interface Stage {
  readonly n: number;
  readonly id: string;
  readonly phase: PhaseId;
  readonly title: string;
  readonly purpose: string;
  readonly why: string;
  readonly steps: readonly string[];
  readonly groups?: readonly StepGroup[];
  readonly destinations: readonly Destination[];
  readonly unavailable?: readonly string[];
  readonly checklist: readonly ChecklistItem[];
  readonly readiness: Readiness;
  readonly readinessNote: string;
  readonly findings: readonly Finding[];
  readonly dependsOn: readonly number[];
  readonly completion: string;
}

const D = {
  profile: { label: "Profile", to: "/profile" },
  temps: { label: "Your TEMPs", to: "/hire" },
  hires: { label: "Hires", to: "/hires" },
  agency: { label: "Agency Settings", to: "/agency" },
  floor: { label: "The Floor", to: "/floor" },
  reports: {
    label: "Think Tank Cycle Reports",
    to: "/think-tank-reports",
    note: "Open to staff and to holders of at least 10 TEMPs.",
  },
  signals: {
    label: "NFA trade signal data",
    to: "/strategy/signals",
    note: "Needs at least one TEMP.",
  },
  strategy: { label: "Strategy", to: "/strategy" },
  config: { label: "Trading Configuration", to: "/live-trading" },
  risk: { label: "Risk", to: "/risk" },
  riskReview: {
    label: "Risk settings & daily review",
    to: "/admin/risk-review",
    adminOnly: true,
    note: "Admins only.",
  },
  record: { label: "Employment Record", to: "/performance" },
  trades: {
    label: "Trades",
    to: "/performance",
    hash: "every-trade",
    note: "Every trade, on the Employment Record.",
  },
  desk: { label: "My desk", to: "/dashboard" },
} as const satisfies Record<string, Destination>;

const audit = (
  label: string,
  status: Readiness,
  incomplete: string,
  why: string,
  next: string,
  owner: "user" | "engineering" = "engineering",
): Finding => ({
  label,
  status,
  incomplete,
  why,
  next,
  owner,
  source: "audit",
});

const NOT_CHECKED = "No automated check exists for this stage, and the audit does not rate it.";

export const STAGES: readonly Stage[] = [
  {
    n: 1,
    id: "s01",
    phase: "prepare",
    title: "Account and agent configuration",
    purpose: "Prepare the TEMP Agency account and the agent roster.",
    why: "Everything later runs on this account, this roster and these settings. A wrong operating mode or an unreviewed role carries into every stage after it.",
    steps: [
      "Confirm you can sign in with the wallet that holds your TEMPs.",
      "Review the agent roster.",
      "Confirm the intended operating mode.",
      "Review agent roles and assignments.",
      "Review the account and wallet settings that are available.",
      "Confirm you can open the application areas the later stages need.",
    ],
    destinations: [D.profile, D.temps, D.hires, D.agency],
    checklist: [
      { key: "s01.account_access", label: "Account access verified." },
      { key: "s01.roster", label: "Agent roster reviewed." },
      { key: "s01.operating_mode", label: "Operating mode reviewed." },
      { key: "s01.roles", label: "Agent roles reviewed." },
      { key: "s01.settings", label: "Required settings reviewed." },
    ],
    readiness: "not_verified",
    readinessNote: NOT_CHECKED,
    findings: [
      audit(
        "Agent roles",
        "partial",
        "The Think Tank roles are steps in a rule-driven workflow. They are not five independent reasoning agents.",
        "Reading a role as an independent second opinion overstates how much checking a setup has had.",
        "Treat each role as a rule step when you review it. Independent agents would be a separate engineering project.",
      ),
    ],
    dependsOn: [],
    completion:
      "You have reviewed the account, the roster, the operating mode, the roles and the settings.",
  },
  {
    n: 2,
    id: "s02",
    phase: "prepare",
    title: "Market intelligence",
    purpose: "Establish reliable market intelligence before strategies are authorized to trade.",
    why: "A strategy is only as good as the data and the checks behind its signals. Stale or unverified data produces confident, wrong setups.",
    steps: [
      "Review the Researcher workflow.",
      "Review the market data feeds that are available.",
      BELL_SCAN_CADENCE_LABEL,
      "Review the Fact Checker and QC steps.",
      "Review the Chief of Staff and Senior Technical Analysis Advisor responsibilities.",
      "Review signal sources and where each value comes from.",
      "Check that market data is current.",
      "Optional: review OptiTrade AI / TradingView as an external signal source. It is not required for any TEMP Agency strategy.",
    ],
    destinations: [D.floor, D.reports, D.signals],
    checklist: [
      { key: "s02.intelligence", label: "Market intelligence reviewed." },
      { key: "s02.feeds", label: "Available feeds reviewed." },
      { key: "s02.scheduling", label: "Scan scheduling reviewed." },
      { key: "s02.validation", label: "Signal validation reviewed." },
      { key: "s02.external_sources", label: "Optional external signal sources reviewed." },
    ],
    readiness: "partial",
    readinessNote: "The Researcher is implemented. The checking steps after it are partial.",
    findings: [
      audit(
        "Researcher",
        "verified",
        "Implemented at the audit date.",
        "It produces the evidence every later check reads.",
        "Nothing outstanding from the audit.",
        "engineering",
      ),
      audit(
        "Fact Checker",
        "partial",
        "Partially implemented.",
        "A value that is not independently recomputed can pass unchallenged.",
        "Engineering completes and tests the Fact Checker.",
      ),
      audit(
        "QC, Chief of Staff and Advisor",
        "partial",
        "Partial. The workflow is rule-driven rather than five independent reasoning agents.",
        "The roles do not give five independent opinions on a setup.",
        "Engineering dependency. Read the roles as rule steps until then.",
      ),
      audit(
        "Scan infrastructure",
        "not_verified",
        "Scheduled scan delivery has not been verified end to end.",
        "A scan that does not complete leaves the reviews out of date.",
        "Engineering verifies real scheduled scans. You can check the time on the newest review.",
      ),
      {
        label: "OptiTrade AI / TradingView (optional)",
        status: "partial",
        incomplete:
          "The app can receive and file alerts for review. No real OptiTrade alert has been captured yet, so the reader is unconfirmed against a real message.",
        why: "Alerts are review-only. They cannot place, propose or approve an order.",
        next: "Optional. An admin creates the webhook address and sends one real alert so the reader can be confirmed.",
        owner: "user",
        source: "repository",
      },
    ],
    dependsOn: [1],
    completion:
      "You have reviewed the research workflow, the feeds, the scan schedule and how signals are validated.",
  },
  {
    n: 3,
    id: "s03",
    phase: "prepare",
    title: "Strategy builder",
    purpose: "Create, select, configure and review the strategies that will be evaluated.",
    why: "The strategy is the rule the desk follows. Every entry, exit and stop comes from what is saved here.",
    steps: [
      "Open Strategy.",
      "Select an existing strategy or create a new one.",
      "Select the intended strategy objective.",
      "Review the strategy rules and settings.",
      "Review the eligible symbols and timeframes.",
      "Review the entry and exit logic.",
      "Review stop-loss and take-profit behaviour.",
      "Review the saved version of the strategy.",
      "Keep strategies unarmed until risk configuration is complete.",
    ],
    destinations: [D.strategy],
    checklist: [
      { key: "s03.selected", label: "Strategy selected or created." },
      { key: "s03.rules", label: "Strategy rules reviewed." },
      { key: "s03.entries", label: "Entry conditions reviewed." },
      { key: "s03.exits", label: "Exit conditions reviewed." },
      { key: "s03.version", label: "Strategy version reviewed." },
      { key: "s03.instruments", label: "Eligible instruments selected." },
    ],
    readiness: "not_verified",
    readinessNote: NOT_CHECKED,
    findings: [],
    dependsOn: [1],
    completion:
      "A strategy is selected or created and you have reviewed its rules, entries, exits, version and instruments. It is still unarmed.",
  },
  {
    n: 4,
    id: "s04",
    phase: "prepare",
    title: "Risk configuration",
    purpose: "Establish the risk restrictions that govern every trading strategy.",
    why: "Risk limits decide the most a trade, a day and the account can lose. They are enforced by the server, not by this checklist.",
    steps: [
      "Review the risk settings.",
      "Review the position-sizing rules.",
      "Review maximum exposure.",
      "Review the stop-loss requirements.",
      "Review the daily loss limits.",
      "Review the balance and equity checks.",
      "Review the safety gate.",
      "Review the kill switch.",
      "Understand the difference: Paused blocks new proposals and orders. Stopped also cancels the open orders this app placed. Neither sells, withdraws or transfers.",
    ],
    destinations: [D.config, D.risk, D.riskReview],
    checklist: [
      { key: "s04.limits", label: "Risk limits reviewed." },
      { key: "s04.sizing", label: "Position sizing reviewed." },
      { key: "s04.stops", label: "Stop-loss rules reviewed." },
      { key: "s04.exposure", label: "Exposure limits reviewed." },
      { key: "s04.kill_switch", label: "Kill switch reviewed." },
      { key: "s04.safety_gate", label: "Safety-gate status reviewed." },
    ],
    readiness: "partial",
    readinessNote:
      "Risk settings exist. The safety gate needed repair and testing at the audit date.",
    findings: [
      audit(
        "Safety gate",
        "partial",
        "The audit found the safety gate requires repair and testing.",
        "The safety gate is the last check before a live order. A gap there matters more than any setting.",
        "A separately authorized engineering project repairs and tests it. Nothing on this page can do that.",
      ),
    ],
    dependsOn: [3],
    completion:
      "You have reviewed the limits, sizing, stops, exposure, the kill switch and the safety gate. Ticking these does not satisfy or bypass any risk check.",
  },
  {
    n: 5,
    id: "s05",
    phase: "paper",
    title: "Paper account and venue configuration",
    purpose: "Configure the intended paper-trading environment.",
    why: "Paper results mean something only when the fees, the slippage and the starting funds match what live trading would face, and when paper is kept apart from live funds.",
    steps: [
      "Review the paper-trading configuration that is available.",
      "Identify the intended paper venue.",
      "Review the starting paper funds.",
      "Review the fee assumptions.",
      "Review the slippage assumptions.",
      "Confirm the paper account is isolated from live funds.",
      "Confirm which paper execution and ledger is active.",
    ],
    destinations: [D.config],
    checklist: [
      { key: "s05.environment", label: "Paper environment reviewed." },
      { key: "s05.funds", label: "Starting funds reviewed." },
      { key: "s05.venue", label: "Venue reviewed." },
      { key: "s05.fees", label: "Fee assumptions reviewed." },
      { key: "s05.separation", label: "Paper/live separation verified." },
    ],
    readiness: "partial",
    readinessNote: "Paper trading exists. It is not yet one consolidated ledger.",
    findings: [
      audit(
        "Isolated paper ledger",
        "partial",
        "More than one paper-ledger implementation exists. There is not one fully consolidated paper ledger.",
        "Two ledgers can disagree about a balance or a position.",
        "Engineering moves paper to one ledger after a verified cutover.",
      ),
      audit(
        "Fees, spread and slippage",
        "partial",
        "Partially modelled.",
        "Under-stated costs make paper results look better than live would be.",
        "Engineering completes the cost model. Compare the assumptions with the venue's fee schedule yourself.",
      ),
    ],
    dependsOn: [4],
    completion:
      "You have reviewed the paper environment, funds, venue and fees, and confirmed paper is kept apart from live.",
  },
  {
    n: 6,
    id: "s06",
    phase: "paper",
    title: "Arm paper strategies",
    purpose: "Select eligible strategies for paper evaluation.",
    why: "A saved strategy does nothing until it is armed. Arming is your decision, made with the application's own controls.",
    steps: [
      "Open the Strategy screen.",
      "Select the intended strategy.",
      "Review its configuration.",
      "Review every required risk restriction.",
      "Confirm paper mode.",
      "Arm the strategy with the existing controls on the Strategy screen. This roadmap never arms anything.",
    ],
    destinations: [D.strategy],
    checklist: [
      { key: "s06.selected", label: "Intended strategies selected." },
      { key: "s06.configuration", label: "Configuration reviewed." },
      { key: "s06.risk", label: "Risk restrictions reviewed." },
      { key: "s06.paper_mode", label: "Paper mode verified." },
      { key: "s06.armed", label: "Eligible strategy armed." },
    ],
    readiness: "not_verified",
    readinessNote: NOT_CHECKED,
    findings: [],
    dependsOn: [3, 4, 5],
    completion:
      "The intended strategy is armed on PAPER through the Strategy screen, after its configuration and risk restrictions were reviewed.",
  },
  {
    n: 7,
    id: "s07",
    phase: "paper",
    title: "Autonomous paper execution",
    purpose: "Begin autonomous paper trading with the existing application functions.",
    why: "This is where the schedule, the data and the strategy run together for the first time. Watching the first orders and exits shows whether they behave as configured.",
    steps: [
      "Open My desk.",
      "Review the automated trading controls.",
      "Confirm paper mode.",
      "Review scheduled execution.",
      "Confirm market data is available.",
      "Observe paper orders and positions.",
      "Review rejected and expired trade ideas.",
      "Monitor execution and exits.",
    ],
    destinations: [D.desk],
    checklist: [
      { key: "s07.paper_mode", label: "Paper mode confirmed." },
      { key: "s07.controls", label: "Execution controls reviewed." },
      { key: "s07.scheduling", label: "Scheduling reviewed." },
      { key: "s07.first_execution", label: "First paper execution observed." },
      { key: "s07.positions", label: "Paper positions reviewed." },
      { key: "s07.exits", label: "Paper exits reviewed." },
    ],
    readiness: "partial",
    readinessNote:
      "Paper trading is implemented in code. Its behaviour while running still requires testing.",
    findings: [
      audit(
        "Paper scheduling",
        "partial",
        "Implemented in code. Runtime checks remain.",
        "Code that exists is not proof that scheduled runs complete.",
        "Engineering runs the runtime checks. You can confirm a scheduled run appears on My desk.",
      ),
      audit(
        "Partial fills and data freshness",
        "partial",
        "Partially handled.",
        "A partial fill or a stale quote can leave a paper position that does not match the plan.",
        "Engineering completes and tests both.",
      ),
    ],
    dependsOn: [6],
    completion:
      "You have seen a paper order placed and a paper exit, in PAPER mode, on the schedule you reviewed.",
  },
  {
    n: 8,
    id: "s08",
    phase: "paper",
    title: "Performance and execution review",
    purpose: "Decide whether paper trading is producing trustworthy, auditable results.",
    why: "A profitable result is not proof of a reliable strategy. The record has to reconcile before the numbers on it can be trusted.",
    steps: [
      "Review the executed trades.",
      "Review entry and exit prices.",
      "Review fees.",
      "Review spread and slippage.",
      "Review partial-fill behaviour.",
      "Review rejected trades.",
      "Review closed and open positions.",
      "Compare strategy performance.",
      "Check that account balances and cash add up.",
    ],
    destinations: [D.trades, D.record, D.desk],
    unavailable: ["Performance has no separate page. It is on the Employment Record."],
    checklist: [
      { key: "s08.history", label: "Trade history reviewed." },
      { key: "s08.prices", label: "Execution prices reviewed." },
      { key: "s08.fees", label: "Fees reviewed." },
      { key: "s08.slippage", label: "Slippage reviewed." },
      { key: "s08.reconciliation", label: "Position reconciliation reviewed." },
      { key: "s08.performance", label: "Strategy performance reviewed." },
    ],
    readiness: "partial",
    readinessNote: "The record exists. The cost and fill modelling behind it is partial.",
    findings: [
      audit(
        "Fees, spread and slippage",
        "partial",
        "Partially modelled.",
        "A result that leaves out costs overstates the strategy.",
        "Engineering completes the cost model.",
      ),
      audit(
        "Partial fills",
        "partial",
        "Partially handled.",
        "Positions can differ from the plan without the record explaining why.",
        "Engineering completes partial-fill handling.",
      ),
    ],
    dependsOn: [7],
    completion:
      "You have reviewed the trades, prices, fees, slippage and positions, and the balances add up.",
  },
  {
    n: 9,
    id: "s09",
    phase: "paper",
    title: "Paper qualification",
    purpose:
      "Decide whether a strategy has enough historical and forward evidence to be considered for live-trading review.",
    why: "Qualification is the evidence gate. Win rate alone never qualifies a strategy.",
    steps: [
      "Review the strategy's historical performance.",
      "Review the available trade history.",
      "Review out-of-sample results.",
      "Review walk-forward testing.",
      "Review drawdown.",
      "Review average gain and average loss.",
      "Review risk-adjusted performance.",
      "Review behaviour across different market conditions.",
      "Check the evidence is long enough and independent.",
    ],
    destinations: [D.strategy, D.record],
    checklist: [
      { key: "s09.historical", label: "Historical evidence reviewed." },
      { key: "s09.forward", label: "Forward paper results reviewed." },
      { key: "s09.drawdown", label: "Drawdown reviewed." },
      { key: "s09.out_of_sample", label: "Out-of-sample evidence reviewed." },
      { key: "s09.walk_forward", label: "Walk-forward evidence reviewed." },
      {
        key: "s09.qualification",
        label: "Strategy qualification reviewed.",
        requiresVerified: true,
      },
    ],
    readiness: "blocked",
    readinessNote:
      "The application cannot verify the qualification criteria yet, so qualification cannot be ticked.",
    findings: [
      audit(
        "Historical trade-results upload",
        "blocked",
        "Missing. There is no way to upload historical trade results.",
        "Without it there is not enough independent history to judge a strategy.",
        "Engineering builds the upload and its validation.",
      ),
      audit(
        "Qualification evidence window",
        "blocked",
        "The qualification reader supplies 45 days. QC requires 12 months.",
        "45 days cannot satisfy a 12-month requirement, so no strategy can truly qualify.",
        "Engineering supplies the full history to the qualification reader.",
      ),
      audit(
        "Walk-forward and holdout",
        "blocked",
        "Misconfigured.",
        "Out-of-sample evidence produced this way cannot be relied on.",
        "Engineering corrects the walk-forward and holdout setup.",
      ),
    ],
    dependsOn: [8],
    completion:
      "The application verifies 12 months of independent evidence, including out-of-sample and walk-forward results. Until then this stage cannot be completed.",
  },
  {
    n: 10,
    id: "s10",
    phase: "live",
    title: "Live infrastructure readiness",
    purpose: "Verify that the application can safely support live trading.",
    why: "Live orders use real funds. Every one must pass the same risk and authority checks, and every fill must be reconciled.",
    steps: [
      "Review the safety gate.",
      "Review pending-entry exposure.",
      "Review order-send recovery.",
      "Review partial-fill handling.",
      "Review exit protection.",
      "Review venue reconciliation.",
      "Review kill-switch behaviour.",
      "Review live order authorization.",
      "Check that every live order passes through the common risk and authority engine.",
    ],
    destinations: [D.config, D.risk],
    checklist: [
      { key: "s10.safety_gate", label: "Safety gate reviewed." },
      { key: "s10.exposure", label: "Exposure checks reviewed." },
      { key: "s10.pending_orders", label: "Pending-order checks reviewed." },
      { key: "s10.reconciliation", label: "Order reconciliation reviewed." },
      { key: "s10.exit_protection", label: "Exit protection reviewed." },
      { key: "s10.kill_switch", label: "Kill switch reviewed." },
    ],
    readiness: "blocked",
    readinessNote:
      "Blocked until the safety defects the audit found are resolved and tested by a separately authorized engineering project.",
    findings: [
      audit(
        "Safety gate",
        "blocked",
        "Requires repair and testing.",
        "It is the last check before real funds are committed.",
        "A separately authorized engineering project repairs and tests it. It is not repaired here.",
      ),
      audit(
        "Canonical trade-idea registry",
        "blocked",
        "Missing at the audit date.",
        "Without one registry, the same idea can be counted or acted on twice.",
        "Engineering builds and verifies the registry.",
      ),
    ],
    dependsOn: [4, 9],
    completion:
      "The safety gate and the order lifecycle have been repaired, tested and verified by engineering.",
  },
  {
    n: 11,
    id: "s11",
    phase: "live",
    title: "Exchange onboarding",
    purpose: "Connect the intended live-trading venue using that venue's own onboarding.",
    why: "Each venue has its own credentials, permissions and order paths. A venue that is connected is not the same as a venue that can trade.",
    steps: ["Choose one venue. Kraken and Robinhood are set up separately and never share a form."],
    groups: [
      {
        title: "Kraken",
        steps: [
          "Review the Kraken credentials.",
          "Review the required API permissions: read balances, create and cancel orders, no withdrawal.",
          "Check credential encryption and account isolation.",
          "Review the supported order and reconciliation paths.",
          "Confirm actual live-entry capability.",
        ],
      },
      {
        title: "Robinhood",
        steps: [
          "Review hosted Trading MCP authorization.",
          "Complete hosted sign-in if you choose this venue.",
          "Review the dedicated Agentic account.",
          "Check the MCP tools and permissions that are available.",
          "Confirm actual order execution, balance, exit and reconciliation support.",
        ],
      },
    ],
    destinations: [
      {
        ...D.config,
        note: "Kraken and Robinhood setup are separate sections of Trading Configuration.",
      },
    ],
    unavailable: [
      "Kraken and Robinhood have no separate pages. The old addresses open Trading Configuration.",
    ],
    checklist: [
      { key: "s11.venue", label: "Intended venue selected." },
      { key: "s11.onboarding", label: "Provider onboarding reviewed." },
      { key: "s11.permissions", label: "Permissions reviewed." },
      { key: "s11.balances", label: "Account balances reviewed." },
      { key: "s11.capabilities", label: "Order capabilities verified." },
    ],
    readiness: "partial",
    readinessNote: "Onboarding exists for both venues. Neither is live-ready because of it.",
    findings: [
      audit(
        "Kraken onboarding",
        "verified",
        "Implemented at the audit date.",
        "It stores the key encrypted and reads balances.",
        "Nothing outstanding for onboarding itself.",
      ),
      audit(
        "Kraken live entries",
        "blocked",
        "Every live entry is locked.",
        "A connected Kraken key cannot open a live position.",
        "Engineering unlocks entries only after the safety work is verified.",
      ),
      audit(
        "Kraken MCP/CLI",
        "blocked",
        "Missing. The codebase does not implement a Kraken MCP/CLI execution path.",
        "Only the direct API connection exists.",
        "Engineering dependency. It needs a reachable bridge address and a token first.",
      ),
      audit(
        "Kraken exits and reconciliation",
        "partial",
        "Partial.",
        "An exit or a fill that is not reconciled leaves the record wrong.",
        "Engineering completes and tests them.",
      ),
      audit(
        "Robinhood hosted MCP sign-in",
        "verified",
        "Implemented at the audit date.",
        "It authorizes the hosted connection.",
        "Nothing outstanding for sign-in itself.",
      ),
      audit(
        "Robinhood MCP orders",
        "blocked",
        "Miswired and incomplete. They do not go through the unified risk and reconciliation path.",
        "An order outside that path skips checks every live order must pass.",
        "Engineering routes them through the common decision step with reconciliation and exits.",
      ),
      audit(
        "Robinhood direct crypto",
        "partial",
        "Partial.",
        "Not every order, balance and exit path is supported.",
        "Engineering completes it.",
      ),
    ],
    dependsOn: [10],
    completion:
      "One venue is connected with the right permissions, and its order, balance, exit and reconciliation paths are verified.",
  },
  {
    n: 12,
    id: "s12",
    phase: "live",
    title: "Live risk and execution verification",
    purpose: "Verify the complete live order lifecycle before any live-trading authorization.",
    why: "Each part of the lifecycle is a place real funds can be lost: sizing, fills, stops, exits and the record of all of them.",
    steps: [
      "Verify venue account balances.",
      "Verify available funds.",
      "Verify order sizing.",
      "Verify entry orders.",
      "Verify partial fills.",
      "Verify order cancellation.",
      "Verify stop-loss placement.",
      "Verify take-profit behaviour.",
      "Verify exits.",
      "Verify reconciliation.",
      "Verify audit logging.",
      "Verify kill-switch behaviour.",
    ],
    destinations: [D.config, D.trades],
    checklist: [
      { key: "s12.balances", label: "Balance verification completed." },
      { key: "s12.order_path", label: "Order-path verification completed." },
      { key: "s12.fills", label: "Fill handling verified." },
      { key: "s12.exits", label: "Exit handling verified." },
      { key: "s12.reconciliation", label: "Reconciliation verified." },
      { key: "s12.risk_controls", label: "Risk controls verified." },
    ],
    readiness: "blocked",
    readinessNote:
      "Readiness here comes from verified capabilities, not from a tick. The capabilities are not verified.",
    findings: [
      audit(
        "Live order lifecycle",
        "blocked",
        "Live entries are locked and the safety gate is unrepaired, so the lifecycle cannot be exercised end to end.",
        "An untested lifecycle is unknown behaviour with real funds.",
        "Engineering completes stages 10 and 11, then verifies the lifecycle on a real account with your explicit permission.",
      ),
    ],
    dependsOn: [10, 11],
    completion:
      "Balances, sizing, entries, fills, stops, exits, reconciliation and the kill switch have each been verified on the real venue.",
  },
  {
    n: 13,
    id: "s13",
    phase: "live",
    title: "Live authorization",
    purpose: "Require an explicit decision by the account holder before live trading begins.",
    why: "Going live is your decision, made once, with the caps in front of you. This roadmap grants no permission and is not a second way to authorize.",
    steps: [
      "Review the selected strategy.",
      "Review its paper qualification evidence.",
      "Review the venue.",
      "Review the available capital.",
      "Review the risk limits.",
      "Review the proposed live-trial caps.",
      "Review every outstanding warning.",
      "Authorize only through the application's existing Go live flow.",
    ],
    destinations: [D.strategy, D.config],
    checklist: [
      { key: "s13.strategy", label: "Strategy reviewed." },
      { key: "s13.evidence", label: "Qualification evidence reviewed." },
      { key: "s13.venue", label: "Venue reviewed." },
      { key: "s13.capital", label: "Capital and risk reviewed." },
      { key: "s13.authorization", label: "Explicit authorization completed." },
    ],
    readiness: "blocked",
    readinessNote: "Depends on stages 9, 10 and 12, which are blocked.",
    findings: [
      audit(
        "Prerequisites",
        "blocked",
        "Paper qualification, live infrastructure and lifecycle verification are not complete.",
        "Authorizing before them would commit real funds to unverified behaviour.",
        "Wait for stages 9, 10 and 12. The Go live flow lists its own blockers and changes nothing while any remain.",
      ),
    ],
    dependsOn: [9, 10, 12],
    completion:
      "You have authorized live trading through the existing Go live flow, with every warning reviewed.",
  },
  {
    n: 14,
    id: "s14",
    phase: "live",
    title: "Capped autonomous live trial",
    purpose:
      "Begin a restricted live-trading trial only after every readiness requirement has passed.",
    why: "A capped trial limits what a mistake can cost while real orders are watched for the first time.",
    steps: [
      "Confirm the explicitly authorized strategy.",
      "Confirm the venue.",
      "Confirm the approved capital allocation.",
      "Confirm the order-size limits.",
      "Confirm the exposure limits.",
      "Confirm the daily loss limits.",
      "Confirm the kill switch.",
      "Observe actual live order execution.",
      "Review every trade and reconciliation event.",
    ],
    destinations: [D.desk, D.trades],
    checklist: [
      { key: "s14.authorization", label: "Live trial authorization verified." },
      { key: "s14.capital_cap", label: "Capital cap verified." },
      { key: "s14.position_limits", label: "Position limits verified." },
      { key: "s14.daily_loss", label: "Daily loss limits verified." },
      {
        key: "s14.first_execution",
        label: "First authorized live execution observed.",
        requiresVerified: true,
      },
      { key: "s14.reconciliation", label: "Reconciliation reviewed." },
    ],
    readiness: "blocked",
    readinessNote:
      "Blocked until the live-trading system has passed its independent safety and execution checks.",
    findings: [
      audit(
        "Live trial",
        "blocked",
        "The live system has not passed its safety and execution checks, and the trial caps are not set.",
        "A trial on an unverified system is not a controlled trial.",
        "Engineering completes stages 10 to 12. You then set the caps and authorize in stage 13.",
      ),
    ],
    dependsOn: [13],
    completion:
      "A first authorized live order has executed inside the caps and has been reconciled.",
  },
  {
    n: 15,
    id: "s15",
    phase: "live",
    title: "Continuous monitoring and review",
    purpose: "Keep autonomous trading safe and auditable after the first live trial.",
    why: "Markets, venues and strategies change. A strategy that qualified once can stop working.",
    steps: [
      "Monitor execution.",
      "Review strategy performance.",
      "Review drawdown.",
      "Review market-data freshness.",
      "Review venue connectivity.",
      "Review order reconciliation.",
      "Review fees and slippage.",
      "Review risk-limit breaches.",
      "Review strategy degradation.",
      "Pause or stand a strategy down with the existing controls. Nothing here promotes a strategy automatically.",
    ],
    destinations: [D.desk, D.record, D.risk],
    checklist: [
      { key: "s15.monitoring", label: "Monitoring reviewed." },
      { key: "s15.performance", label: "Performance reviewed." },
      { key: "s15.breaches", label: "Risk breaches reviewed." },
      { key: "s15.venue_health", label: "Venue health reviewed." },
      { key: "s15.degradation", label: "Strategy degradation reviewed." },
      { key: "s15.schedule", label: "Ongoing review schedule established." },
    ],
    readiness: "not_verified",
    readinessNote: NOT_CHECKED,
    findings: [],
    dependsOn: [14],
    completion:
      "You review execution, performance, breaches and venue health on a schedule you have set.",
  },
];

/* ------------------------------------------------------------- arithmetic */

export function stagesOf(phase: PhaseId): Stage[] {
  return STAGES.filter((s) => s.phase === phase);
}

/** An item that cannot be ticked while its stage is not VERIFIED. */
export function isLocked(stage: Stage, item: ChecklistItem): boolean {
  return item.requiresVerified === true && stage.readiness !== "verified";
}

export function roadmapItem(
  key: string,
): { stage: Stage; item: ChecklistItem; locked: boolean } | null {
  for (const stage of STAGES) {
    const item = stage.checklist.find((i) => i.key === key);
    if (item) return { stage, item, locked: isLocked(stage, item) };
  }
  return null;
}

/** A tick on a locked item is ignored, wherever it came from. */
function ticked(stage: Stage, done: ReadonlySet<string>): number {
  return stage.checklist.filter((i) => done.has(i.key) && !isLocked(stage, i)).length;
}

export function stageProgress(stage: Stage, done: ReadonlySet<string>): Progress {
  const n = ticked(stage, done);
  return n === 0 ? "not_started" : n === stage.checklist.length ? "completed" : "in_progress";
}

export function stageTicks(
  stage: Stage,
  done: ReadonlySet<string>,
): { done: number; total: number } {
  return { done: ticked(stage, done), total: stage.checklist.length };
}

/** Ticked items over all items, as a whole percentage. Says nothing about profit, strategy quality or readiness. */
export function percentDone(stages: readonly Stage[], done: ReadonlySet<string>): number {
  const total = stages.reduce((n, s) => n + s.checklist.length, 0);
  const got = stages.reduce((n, s) => n + ticked(s, done), 0);
  return total === 0 ? 0 : Math.floor((got / total) * 100);
}

export interface NextAction {
  readonly stage: Stage;
  readonly item: ChecklistItem;
}

/** The first item, in stage order, that can still be ticked. Null when only locked items remain. */
export function nextAction(done: ReadonlySet<string>): NextAction | null {
  for (const stage of STAGES) {
    const item = stage.checklist.find((i) => !done.has(i.key) && !isLocked(stage, i));
    if (item) return { stage, item };
  }
  return null;
}

export interface RoadmapSummary {
  readonly overall: number;
  readonly paper: number;
  readonly live: number;
  readonly completedStages: number;
  readonly blockedStages: number;
  readonly totalStages: number;
  readonly next: NextAction | null;
  readonly lastUpdate: string | null;
}

export function roadmapSummary(
  rows: readonly { key: string; done: boolean; updatedAt: string }[],
): RoadmapSummary {
  const done = doneSet(rows);
  const lastUpdate = rows.reduce<string | null>(
    (max, r) => (max === null || r.updatedAt > max ? r.updatedAt : max),
    null,
  );
  return {
    overall: percentDone(STAGES, done),
    paper: percentDone(stagesOf("paper"), done),
    live: percentDone(stagesOf("live"), done),
    completedStages: STAGES.filter((s) => stageProgress(s, done) === "completed").length,
    blockedStages: STAGES.filter((s) => s.readiness === "blocked").length,
    totalStages: STAGES.length,
    next: nextAction(done),
    lastUpdate,
  };
}

export function doneSet(rows: readonly { key: string; done: boolean }[]): Set<string> {
  return new Set(rows.filter((r) => r.done).map((r) => r.key));
}

export function stageNumber(n: number): string {
  return String(n).padStart(2, "0");
}
