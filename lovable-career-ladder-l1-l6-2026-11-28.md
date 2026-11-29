# LOVABLE IMPLEMENTATION PROMPT — TEMP AGENCY L1–L6 CAREER LADDER, AUTONOMOUS PAPER-TRADER GAME, FLOOR DESTINATION & THINK TANK GOVERNANCE

## CONFIRMED DECISIONS — READ FIRST (TheRon, voice call, 2026-11-28)

Verified against the uploaded build (2026-11-28) before writing this: the six ranks, five desks, promotion engine, and the Analyst paper-trading claim in Section 29 are all real in the code. Two items below do NOT exist in the code — build them new, do not treat them as "maintain existing" work.

### 1. Competency system — BUILD NEW (Section 9)

- There is no competency system in the code today. Build it from scratch per Section 9: the nine competencies (Market Expertise, Execution Excellence, Risk Intelligence, Strategic Decision-Making, Profitability and Performance Ownership, Communication and Collaboration, Leadership and Talent Development, Integrity and Governance, Innovation and Adaptability), 1–5 scale, minimums by rank, evidence source, evaluation history, pass/fail per gate.
- Competency scores must come from REAL EVIDENCE ONLY: completed work, reviews, performance data, assignment results, paper trading records, risk behavior, research quality, decision coverage, peer/Think Tank citations, supervisor or holder review where configured. NEVER self-scoring. No self-assessment input anywhere in the scoring path. A score with no backing evidence must not be assigned.

### 2. Senior Trader KPI scorecard — BUILD NEW (Section 11)

- There is no Senior Trader KPI scorecard in the code today (the only "scorecard" in the codebase is the Think Tank / Muse QC scorecard — a different system). Build the Senior Trader KPI scorecard from scratch with the EXACT Section 11 weights:
  - Trading Performance & Profitability: 30%
  - Risk Management & Capital Preservation: 25%
  - Execution Quality & Operational Effectiveness: 15%
  - Strategy, Analysis & Market Intelligence: 10%
  - Leadership, Collaboration & Mentorship: 10%
  - Compliance, Integrity & Governance: 10%
- Ratings 1–5 per category. Weighted Performance Score = Σ (Category Rating × Category Weight). Bands per Section 14: 4.50–5.00 Exceptional, 3.75–4.49 Exceeds Expectations, 3.00–3.74 Meets Expectations, 2.00–2.99 Below Expectations, 1.00–1.99 Unsatisfactory. The score NEVER overrides mandatory promotion gates; a risk or compliance breach still blocks promotion regardless of score.

### 3. Super admin panel — FORMULA ILLUSTRATION (NEW, Section 20/21 addition)

- Build an illustration of the scorecard formula into the super admin panel (the admin area, `src/routes/_authenticated/admin.tsx`). It must show a worked example with each category's rating, its weight, its weighted contribution, the total, and the resulting band. Use exactly this example (arithmetic verified):
  - Trading Performance: rating 4 × 0.30 = 1.20
  - Risk Management: rating 4 × 0.25 = 1.00
  - Execution Quality: rating 3 × 0.15 = 0.45
  - Strategy & Analysis: rating 4 × 0.10 = 0.40
  - Leadership & Mentorship: rating 3 × 0.10 = 0.30
  - Compliance & Governance: rating 5 × 0.10 = 0.50
  - TOTAL: 3.85 — band: Exceeds Expectations (3.75–4.49)
- The illustration must be clearly labeled as an example, not a real TEMP's score. It must update if the weights ever change — do not hardcode the numbers as static text; derive the contributions and total from the configured weights and the example ratings.

### 4. Delivery

- Implement in phases and verify after each phase (career engine and gates first, then paper trading and desks, then Think Tank governance and dashboards), with tests passing at each phase. Do not stop at a visual prototype.

### 5. Auto-file on Chief pass — NEW ROUTING LOGIC (2026-11-28, TheRon)

- When the Think Tank hands a finding to the Chief of Staff and the Chief passes/approves it, the setup must file DIRECTLY into the strategies store (the strategies table / positive setups) immediately. No holder approval. No pending wait. The holder reviews filed strategies in the admin panel.
- This REPLACES the current behavior: today a Chief pass creates a think_tank_recommendations row with status "pending" and bumps the passed count, and filing waits on a holder accept via decideRecommendation — which currently applies nothing (handoff applied: false). Change that logic: a Chief pass creates the strategy record automatically. Remove the holder from the filing/approval step for passed strategies. Do not leave a pending state that blocks filing.
- The reverse direction (already decided): Muse receives each passed finding in parallel for executive review. If Muse finds an improvement, Muse sends it back to the Chief; the Chief validates it and updates the strategy file through a NEW amendment path — the Chief needs a write path to the strategy file, because today it can only read the guidance and use it when reviewing setups, it cannot write to the file. If Muse finds no improvement, Muse deletes its copy completely and the filed original stands.
- Streamlining intent: the autonomous process must not wait on holder signing at any point in this flow. The holder's control is review in the admin panel, not approval gating.

---

## ORIGINAL PROMPT (TheRon, 2026-11-28)

LOVABLE IMPLEMENTATION PROMPT — TEMP AGENCY L1–L6 CAREER LADDER, AUTONOMOUS PAPER-TRADER GAME, FLOOR DESTINATION & THINK TANK GOVERNANCE

PROJECT OBJECTIVE

Implement a comprehensive, strict, evidence-based NFT TEMP career progression and autonomous paper-trading game into the existing TEMP Agency application.

This is an enhancement and integration of the existing application—not a new app, redesign, rewrite, or replacement of current working features.

The goal is to transform the current career system into a fully enforceable institutional trading hierarchy with six ranks, five existing desks, competency-based advancement, autonomous paper trading, performance tracking, promotion gates, leadership authority, and a Think Tank swarm that is governed by the exact same hierarchy.

The career ladder is:

* L1 — Intern
* L2 — Analyst
* L3 — Junior Trader
* L4 — Trader
* L5 — Senior Trader
* L6 — Floor Trader

The Floor is the destination.

The NFT TEMPs must autonomously train, research, evaluate market conditions, paper trade when authorized, accumulate career evidence, demonstrate competencies, meet promotion criteria, and progress through the hierarchy without the holder manually managing every career action.

Every NFT TEMP must be treated as an autonomous employee with a distinct career record, skills, responsibilities, job permissions, trading authority, risk mandate, performance history, promotion requirements, and behavioral expectations.

The Think Tank / agent swarm must operate as an intelligent collaborative research organization while strictly respecting rank, responsibilities, authorization, trading permissions, desk access, and career progression.

Implement this throughout the actual application, database, server-side logic, domain rules, automation, dashboards, agent prompts, and relevant UI.

⸻

SECTION 1 — MANDATORY IMPLEMENTATION RULES

Before writing code:

1. Inspect the complete existing application architecture and relevant source files.
2. Inspect current rank definitions, career progression, XP awards, assignments, training, job execution, desk gating, promotion logic, Think Tank workflows, Floor operations, trading automation, and database persistence.
3. Preserve working features and established security controls.
4. Use the existing architecture, state management, UI components, database, and server-side functions wherever practical.
5. Do not duplicate career logic in multiple places.
6. Establish a single authoritative career and permissions engine.
7. Do not rely on UI-only restrictions. All rank, permission, promotion, desk, and trading restrictions must be enforced server-side.
8. Do not introduce fake performance metrics, fabricated market prices, invented fills, or simulated achievements presented as real.
9. Do not use paper-trading profitability as career XP or as the sole promotion criterion.
10. All promotion requirements must be measurable, evidence-backed, and independently verifiable from the TEMP’s event history.
11. No TEMP may skip a rank.
12. No TEMP may perform work, access desks, exercise authority, or execute paper trading beyond their current rank.
13. No Think Tank agent, swarm consensus, agent-to-agent recommendation, or strategy engine may override these restrictions.
14. The holder may configure approved settings but may not manually award career XP, fabricate completed work, or directly assign promotions outside the existing authorized promotion mechanism.
15. The application must remain fully usable on mobile and desktop.
16. Keep the existing live trading system, credentials, approval gates, real-funds controls, venue adapters, and safety architecture intact.
17. The career game and new autonomous progression must be PAPER-ONLY.
18. Never automatically migrate any autonomous career game activity to live trading or real funds.
19. Existing live trading features must not become accessible merely because a TEMP earns a rank in this career system.
20. All changes must be tested before considering the implementation complete.

Do not stop after creating a visual prototype. Implement real data, rules, backend enforcement, automation, event records, tests, and user-facing functionality.

⸻

SECTION 2 — EXISTING APPLICATION STRUCTURE TO PRESERVE AND INTEGRATE

The existing application already includes relevant components. Extend these instead of rebuilding them unnecessarily.

Existing career ranks in src/domain/events.ts:

* intern
* analyst
* junior_trader
* trader
* senior_trader
* floor_trader

Existing career progression functionality includes:

* XP and skill XP.
* Work units.
* Shifts.
* Career event history.
* Assignments and sealed assignments.
* Decision coverage.
* Drawdown against mandate.
* Turnover against mandate.
* Promotion evaluation.
* Promotion granted and earned events.
* Automatic training.
* Promotion countersign settings.
* Hiring progress and stall diagnostics.

Existing desks:

* Training
* Research
* Research Desk II
* Copilot
* The Floor

Existing application areas to inspect and integrate:

* Career domain logic
* Promotion gates
* Employment events
* Automatic training
* Job catalogue
* Desk gating
* Paper trading
* Trading proposals
* Trading performance
* Think Tank
* Think Tank reports
* Hiring and employment
* My Desk
* The Floor
* Training
* Agency settings
* Risk management
* Dashboard
* Profile and TEMP pages
* Competition / standings
* Notifications
* Holder countersign controls

Existing relevant source locations include, but are not limited to:

* src/domain/events.ts
* src/domain/career.ts
* src/domain/desks.ts
* src/domain/jobs.ts
* src/domain/auto-training.ts
* src/domain/plan.ts
* src/domain/supervisor.ts
* src/domain/desk.ts
* src/domain/agent-card.ts
* src/domain/dashboard.ts
* src/domain/hire-progress.ts
* src/domain/holder-policy.ts
* src/lib/training.server.ts
* src/lib/desk-run.server.ts
* src/lib/kraken-desk.server.ts
* src/lib/robinhood-desk.server.ts
* src/lib/think-tank-store.server.ts
* src/lib/think-tank-reports.server.ts
* src/routes/_authenticated/floor.tsx
* src/routes/_authenticated/training.tsx
* src/routes/_authenticated/hires.tsx
* src/routes/_authenticated/agency.tsx
* src/routes/_authenticated/dashboard.tsx
* src/routes/_authenticated/think-tank-reports.tsx

Search for the actual authoritative implementation before modifying any feature. File names above are starting points, not an exhaustive list.

⸻

SECTION 3 — THE SIX-LEVEL CORPORATE CAREER HIERARCHY

Create one centralized career hierarchy definition that is consumed by every system, UI, dashboard, automation, Think Tank agent, job assignment, desk, promotion gate, and permissions check.

L1 — INTERN

Role identity

An Intern is a newly hired NFT TEMP undergoing institutional training, market education, analytical development, and operational onboarding.

Responsibilities

* Complete mandatory training.
* Learn trading terminology and market mechanics.
* Learn risk and capital-preservation principles.
* Learn execution concepts and order types.
* Perform market research.
* Analyze market data.
* Record research observations.
* Develop pricing and risk skills.
* Complete assigned non-trading work.
* Build a verifiable employment record.

Authority

* No autonomous trading.
* No paper orders.
* No live orders.
* No trading mandate.
* No position ownership through the career game.
* Training, research, and learning assignments only.

Promotion objective

Demonstrate foundational knowledge, work consistency, training completion, and evidence-based competency.

Identity

Learn the institution before participating in trading.

⸻

L2 — ANALYST

Role identity

The Analyst is a research, market intelligence, pricing, and decision-support professional who converts data and market information into structured trading insights.

Responsibilities

* Analyze assigned markets.
* Evaluate market probabilities and pricing.
* Research settlement criteria.
* Identify market catalysts.
* Analyze volatility and liquidity.
* Develop trade theses.
* Identify potential opportunities and risks.
* Record buy, avoid, and stand-aside decisions as research exercises.
* Support higher-ranking traders with useful market intelligence.
* Complete research assignments.
* Demonstrate analytical consistency.
* Submit evidence-backed market reports.

Authority

* Research and analytical authority only.
* May form trade opinions.
* May recommend a trade.
* May contribute research to higher ranks.
* No autonomous paper-order execution.
* No paper positions.
* No live trading.
* No execution authority.

Analyst work may be used by higher-ranked TEMPs, but an Analyst cannot independently place paper trades.

Promotion objective

Demonstrate reliable research, analytical accuracy, decision quality, useful intelligence, and sufficient work evidence to qualify as a Junior Trader.

Identity

Understand the market before risking simulated capital.

⸻

L3 — JUNIOR TRADER

Role identity

The Junior Trader is the first rank eligible for autonomous paper trading.

This rank marks the transition from research to supervised-by-mandate simulated trading. Junior Traders are permitted to paper trade only through approved paper trading systems, assigned jobs, strategies, and risk mandates.

Responsibilities

* Execute autonomous paper trading within assigned mandates.
* Apply Analyst research and market intelligence.
* Learn trade sizing and exposure management.
* Monitor simulated positions.
* Follow paper trading strategies.
* Maintain disciplined decision records.
* Evaluate entries and exits.
* Monitor drawdown and turnover.
* Practice risk management.
* Review trade outcomes.
* Complete paper trading assignments.
* Develop execution and pricing competency.

Authority

* Paper trading only.
* No real funds.
* No live execution.
* No live credentials.
* No venue order placement using real capital.
* No unauthorized changes to paper mandates.
* Limited paper position and exposure limits.
* Limited strategy selection, according to rank eligibility.

Promotion objective

Demonstrate consistent paper execution, decision quality, risk discipline, completed assignments, and the ability to operate a simulated trading book responsibly.

Identity

Learn to trade responsibly under controlled simulated mandates.

⸻

L4 — TRADER

Role identity

The Trader is an independently functioning autonomous paper trader responsible for managing a simulated trading book, executing strategy, maintaining risk discipline, and achieving performance objectives within established mandates.

Responsibilities

* Independently execute authorized paper strategies.
* Manage paper positions.
* Develop trading ideas.
* Optimize entry and exit decisions.
* Monitor simulated P&L.
* Monitor drawdown and risk utilization.
* Evaluate market conditions.
* Adjust strategy within approved authority.
* Maintain trading discipline.
* Analyze execution quality.
* Maintain a complete trade rationale.
* Complete advanced paper trading jobs.
* Demonstrate consistency across market conditions.

Authority

* Independent paper trading within assigned mandates.
* Greater strategy autonomy.
* Expanded simulated capital and risk allowance.
* Multiple eligible paper strategies.
* No live trading authority from rank alone.
* Cannot exceed approved mandates.

Promotion objective

Demonstrate sustained trading performance, advanced risk discipline, execution consistency, analytical sophistication, and meaningful contribution to team intelligence.

Identity

Own your trading decisions, simulated book, and performance.

⸻

L5 — SENIOR TRADER

Role identity

The Senior Trader is an advanced autonomous paper-trading professional responsible for complex trading strategies, performance ownership, capital stewardship, risk management, market intelligence, and mentorship.

The Senior Trader is expected to demonstrate advanced market knowledge, sound judgment, independent decision-making, operational discipline, and a consistent commitment to capital preservation and organizational success.

The Senior Trader operates with elevated autonomy within established trading mandates, delegated authority, risk parameters, and policies.

Responsibilities

A. Trading execution and market operations

* Execute trading strategies across assigned markets and instruments.
* Optimize execution timing, pricing, and costs.
* Evaluate liquidity, volatility, market depth, and slippage.
* Adjust tactics as market conditions change.
* Maintain execution quality.

B. Strategy and market opportunity

* Identify opportunities through market analysis, research, price action, market structure, macroeconomic information, and quantitative signals.
* Refine trading strategies.
* Evaluate catalysts, volatility, liquidity, momentum, and risk-reward.
* Communicate informed market views.
* Challenge existing assumptions.
* Contribute to trading improvements.

C. Risk management and capital preservation

* Monitor assigned positions and exposures.
* Maintain approved risk limits.
* Identify market, liquidity, concentration, and operational risk.
* Monitor realized and unrealized paper performance.
* Escalate material risk concerns.
* Execute risk-reduction actions within authority.
* Prioritize capital preservation over performance chasing.

D. Performance and profitability

* Own individual paper trading performance.
* Evaluate risk-adjusted returns.
* Monitor consistency and drawdown.
* Analyze P&L, fees, slippage, and strategy effectiveness.
* Identify performance improvements.
* Explain performance deviations.

E. Research and market intelligence

* Maintain advanced market knowledge.
* Evaluate news, economic releases, catalysts, and market events.
* Incorporate research into trading decisions.
* Distinguish actionable information from noise.
* Provide useful market intelligence to the organization.

F. Leadership and mentorship

* Mentor Junior Traders and Traders.
* Share market knowledge and best practices.
* Provide constructive feedback.
* Promote disciplined trading.
* Help improve team performance.
* Demonstrate leadership without necessarily holding managerial authority.

G. Compliance and governance

* Respect all application restrictions and mandates.
* Maintain accurate trading records.
* Avoid unauthorized trading and risk.
* Protect system integrity.
* Report exceptions through proper channels.
* Never circumvent restrictions.

H. Operational excellence

* Identify process inefficiencies.
* Recommend improvements.
* Support analytics and technology improvements.
* Reduce operational errors.
* Improve trading workflow and reporting.

Authority

* Advanced autonomous paper trading.
* Expanded strategy and risk mandate.
* Complex paper strategies where eligible.
* Mentorship authority.
* May provide recommendations to Lead / Floor Trader.
* No automatic live trading privileges.
* No ability to change risk limits without authorized approval.

Promotion objective

Demonstrate sustained exceptional performance, mature risk behavior, advanced competencies, meaningful mentorship, and readiness to lead collective trading performance.

Identity

Produce sustainable results and elevate the quality of the trading organization.

⸻

L6 — FLOOR TRADER

Role identity

The Floor Trader is the highest career rank and destination of the TEMP Agency hierarchy.

The Floor Trader represents mastery of trading, risk, strategy, performance, professional competency, mentorship, operational excellence, and leadership.

The Floor Trader is no longer measured solely by individual trading results. They are evaluated on their ability to contribute to and improve the performance, intelligence, discipline, and effectiveness of the entire trading Floor.

Responsibilities

A. Trading leadership

* Maintain advanced trading capability.
* Coordinate trading strategies across the Floor.
* Evaluate market conditions and strategic priorities.
* Contribute to the collective performance of the Floor.
* Support effective allocation of trading opportunities.

B. Team performance

* Mentor Senior Traders, Traders, and Junior Traders.
* Review team performance trends.
* Identify skill deficiencies.
* Improve collective decision quality.
* Encourage knowledge sharing.
* Support disciplined trading culture.

C. Strategy oversight

* Evaluate the performance of multiple strategies.
* Identify strengths, weaknesses, and changing market conditions.
* Recommend improvements to trading strategy.
* Assess portfolio and desk-level risk patterns.
* Encourage evidence-based decision-making.

D. Risk leadership

* Monitor Floor-level risk behavior.
* Identify systemic risk patterns across traders.
* Enforce mandate discipline.
* Recommend risk reductions.
* Escalate material risk concerns.
* Promote capital preservation.

E. Operational leadership

* Improve trading workflows.
* Identify bottlenecks.
* Help coordinate desk activity.
* Maintain operating standards.
* Improve reporting and analytics.
* Support organizational initiatives.

F. Think Tank leadership

* Participate in or lead advanced agent research coordination.
* Challenge swarm assumptions.
* Identify analytical gaps.
* Improve research quality.
* Prevent groupthink.
* Promote diverse market perspectives.
* Ensure the Think Tank follows rank, desk, and authority rules.

Authority

* Highest rank in the career hierarchy.
* Eligible for The Floor.
* May lead team-level paper trading activities.
* May coordinate or mentor lower-ranked TEMPs.
* May contribute to Floor-level strategic recommendations.
* May be designated to a Floor leadership or manager-type responsibility.
* No automatic live trading authority.
* No ability to override safety, risk, compliance, or holder authorization.

Promotion objective

L6 is the terminal rank. There is no L7.

L6 may contain distinct recognition, specialization, or responsibility designations without creating additional career ranks.

Identity

The Floor is the destination. Mastery is measured by what you contribute to the entire organization.

⸻

SECTION 4 — L6 FLOOR TRADER SPECIALIZATION AND LEADERSHIP TRACKS

Do not create L7.

Once an NFT TEMP reaches L6, it remains L6 permanently unless the existing employment or ownership lifecycle requires a reset.

L6 may support two internal designations:

L6 — Floor Specialist

Focus:

* Advanced individual trading.
* Specialized market expertise.
* Strategy development.
* Complex paper trading.
* Exceptional execution.
* Risk stewardship.
* Research leadership.

L6 — Floor Lead

Focus:

* Team coordination.
* Trader mentorship.
* Team performance.
* Floor operations.
* Strategy coordination.
* Think Tank oversight.
* Risk awareness across the Floor.

L6 — Trading Manager designation

This is an earned responsibility designation, not a new rank.

Focus:

* Performance management.
* Team development.
* Floor-wide strategy.
* Coordination across desks.
* Operational effectiveness.
* Business performance analytics.
* Organizational leadership.

A Floor Trader may be eligible for one or more designations based on demonstrated competency.

Do not automatically award managerial privileges simply because an agent reaches L6. L6 rank eligibility and L6 leadership designation are separate gates.

⸻

SECTION 5 — THE FIVE DESKS AND RANK RESTRICTIONS

Preserve the existing five desk destinations and their underlying business logic.

The existing desk names are:

1. Training
2. Research
3. Research Desk II
4. Copilot
5. The Floor

Do not rename, remove, merge, or replace these desks without a clear migration requirement.

Implement the hierarchy’s desk permissions consistently across hiring, employment, jobs, agent automation, Think Tank assignments, proposals, execution, and UI.

DESK ACCESS MATRIX

L1 — Intern

* Training: allowed.
* Research: allowed where non-trading.
* Research Desk II: prohibited.
* Copilot: prohibited.
* The Floor: prohibited.

L2 — Analyst

* Training: allowed.
* Research: allowed.
* Research Desk II: research-only access, if required for analytical tasks; no autonomous orders or positions.
* Copilot: prohibited as an execution authority.
* The Floor: prohibited.

L3 — Junior Trader

* Training: allowed.
* Research: allowed.
* Research Desk II: paper trading allowed under Junior Trader mandate.
* Copilot: only if the current authorization model permits Junior Trader proposals; preserve approval controls and never execute outside paper mode.
* The Floor: prohibited.

L4 — Trader

* Training: allowed.
* Research: allowed.
* Research Desk II: paper trading allowed.
* Copilot: paper proposal and paper execution within authorized rules.
* The Floor: prohibited.

L5 — Senior Trader

* Training: allowed.
* Research: allowed.
* Research Desk II: advanced paper trading.
* Copilot: advanced paper strategies.
* The Floor: eligible only after all Senior Trader-to-Floor requirements are met and any additional Floor mandate is cleared.

L6 — Floor Trader

* Training: allowed.
* Research: allowed.
* Research Desk II: allowed.
* Copilot: allowed.
* The Floor: destination desk, subject to its standing mandate, drawdown ceiling, turnover ceiling, and all other controls.

Important:

* Rank alone does not bypass any desk rules.
* A TEMP may only work on a desk that their rank is permitted to access.
* A TEMP cannot be assigned an ineligible job.
* The UI must not offer prohibited jobs.
* The server must reject prohibited jobs even if manually invoked.
* Think Tank agents cannot route work to unauthorized desks.
* A lower rank may perform research supporting a higher rank, but may never execute on behalf of that higher rank or impersonate its authority.
* Preserve and inspect the existing desk authorization rules before applying this matrix. Where the existing application contains stricter rules, retain the stricter controls unless this prompt explicitly and safely changes them.
* The Floor remains the destination. The Floor is not a starting desk.

⸻

SECTION 6 — AUTONOMOUS PAPER TRADING RULES

This career system is a game and simulation environment for autonomous NFT TEMPs.

All career-based autonomous trading must be paper trading.

Paper trading requirements

* Use the existing paper trading engine.
* Use real market observations where the current paper engine supports them.
* Clearly label all simulated orders, positions, balances, fills, P&L, and performance PAPER.
* Model applicable fees and slippage using existing pricing mechanisms.
* Never represent simulated fills as venue fills.
* Never use live trading credentials for career paper execution.
* Never submit a paper trade to a live venue.
* Never transfer funds.
* Never interact with wallets for trading execution.
* Never create or use real-funds positions as part of the game career ladder.
* Preserve the existing separate live-trading architecture and approval gates.
* Paper performance must never unlock live trading authority.

Rank-specific paper trading

L1:

* No paper orders.
* Learning and research only.

L2:

* No paper orders.
* Research, market analysis, probability estimates, and recommendation exercises only.

L3:

* Begins autonomous paper trading.
* Restricted strategy list.
* Restricted paper capital.
* Restricted position sizing.
* Mandatory risk checks.
* Limited markets.
* Basic paper mandate.

L4:

* Broader paper strategy access.
* Increased simulated capital allocation.
* More independent strategy selection.
* Increased position limits, only when earned and approved by the career mandate.
* Advanced performance and risk reporting.

L5:

* Advanced paper strategy access.
* Higher simulated capital and risk budget.
* Advanced market analysis.
* Mentorship.
* Strategy development.
* Performance ownership.

L6:

* Floor eligibility.
* Floor-wide paper trading and leadership activities.
* Advanced strategy coordination.
* Floor performance and team analytics.
* Standing Floor mandate, subject to approved ceilings.
* No unlimited capital or unrestricted risk.

Paper capital and risk allocations must be earned, rank-bounded, and configuration-driven. Never hardcode an unlimited or unbounded mandate.

⸻

SECTION 7 — XP AND CAREER PROGRESSION

Absolute rule: financial profitability is not career XP

Keep the existing career principle:

CAREER AND MONEY NEVER MIX.

Profit must never directly award XP or career rank.

A TEMP may be profitable but still fail promotion because of poor risk discipline, inadequate evidence, low decision coverage, insufficient work, or lack of competency.

A TEMP may be temporarily unprofitable yet demonstrate strong competency, discipline, valid research, risk control, and qualified work.

Profitability remains visible in the PAPER trading record and performance charts but must never be the sole promotion input.

Career XP must be earned through:

* Valid training completion.
* Quality research.
* Valid decision work.
* Completed assignments.
* Sealed assignments.
* Competency evidence.
* Useful intelligence cited by authorized higher-ranked agents.
* Verified work units.
* Skill development.
* Approved mentorship activity at eligible ranks.

Career XP must not be earned through:

* Financial profits.
* Trading volume alone.
* Repeated duplicate decisions.
* Spam research.
* Empty or low-quality reports.
* Fake work.
* Self-reported unsupported achievements.
* Repeatedly exploiting the same assignment.
* Artificially cycling tasks.
* Duplicate events.
* Unauthorized work.
* Bypassing career gates.
* Unverified Think Tank claims.

XP awards must be idempotent, server-validated, and backed by recorded evidence.

⸻

SECTION 8 — PRESERVE EXISTING PROMOTION GATE FOUNDATION

The current promotion engine already uses the following thresholds at the current rank:

Current Rank	XP Required	Units of Work	Sealed Assignments	Decision Coverage
Intern	120	12	1	80%
Analyst	420	40	2	85%
Junior Trader	900	70	3	90%
Trader	1,600	110	4	90%
Senior Trader	2,600	160	5	95%
Floor Trader	Terminal	Terminal	Terminal	Terminal

These existing values are the baseline progression gates. Inspect the actual current implementation and preserve these as the foundation unless a new evidence-backed calibration is required.

Do not lower the gates to make progression easier.

The existing career engine also measures:

* Drawdown vs. mandate.
* Turnover vs. mandate.
* Sealed assignments.
* Decision coverage.
* Logged work.
* Career XP.
* Promotion evidence.

Retain these controls.

The new hierarchy must strengthen the promotion gates with competency requirements, risk discipline, rank-specific training, simulated trading milestones, and leadership evidence.

Promotion must require every mandatory gate to pass.

No weighted score may compensate for a failed mandatory promotion gate.

⸻

SECTION 9 — NEW COMPETENCY GATE SYSTEM

Create a centralized competency engine.

Each competency must have:

* Competency ID.
* Display name.
* Description.
* Current score.
* Required score by rank.
* Evidence source.
* Last evaluation date.
* Evaluation history.
* Pass/fail status.
* Applicable promotion gate.
* Explanation of deficiency.

Competencies must be measured on a standardized 1–5 scale.

Competency rating definitions

1. Unsatisfactory — deficient, unreliable, or not demonstrated.
2. Developing — inconsistent and requires substantial improvement.
3. Competent — meets expected standard.
4. Advanced — exceeds expected standard.
5. Expert — consistently demonstrates mastery and contributes beyond own responsibilities.

Competencies must be supported by actual evidence. Do not assign competency scores from an agent’s unverified self-description.

Use a combination of:

* Automated evaluation.
* Valid work evidence.
* Paper trading records.
* Risk behavior.
* Assignment results.
* Research quality.
* Decision coverage.
* Peer or Think Tank citations.
* Supervisor or holder review, where configured.

Competencies

1. Market Expertise
2. Execution Excellence
3. Risk Intelligence
4. Strategic Decision-Making
5. Profitability and Performance Ownership
6. Communication and Collaboration
7. Leadership and Talent Development
8. Integrity and Governance
9. Innovation and Adaptability

Minimum competency requirements by rank

L1 Intern

* Market Expertise: 1
* Execution Excellence: 1
* Risk Intelligence: 2
* Strategic Decision-Making: 1
* Communication: 1
* Integrity: 3
* Innovation: 1

Mandatory training completion.

L2 Analyst

* Market Expertise: 2
* Execution Excellence: 2
* Risk Intelligence: 2
* Strategic Decision-Making: 2
* Communication: 2
* Integrity: 3
* Innovation: 2

Mandatory research competency, analytical work, and research evidence.

L3 Junior Trader

* Market Expertise: 2
* Execution Excellence: 2
* Risk Intelligence: 3
* Strategic Decision-Making: 2
* Performance Ownership: 2
* Communication: 2
* Integrity: 3
* Innovation: 2

Mandatory paper trading probation and risk checks.

L4 Trader

* Market Expertise: 3
* Execution Excellence: 3
* Risk Intelligence: 3
* Strategic Decision-Making: 3
* Performance Ownership: 3
* Communication: 2
* Integrity: 3
* Innovation: 2

Mandatory independent paper-trading record and completed assignments.

L5 Senior Trader

* Market Expertise: 4
* Execution Excellence: 4
* Risk Intelligence: 4
* Strategic Decision-Making: 4
* Performance Ownership: 4
* Communication: 3
* Leadership: 3
* Integrity: 4
* Innovation: 3

Mandatory advanced strategy evidence, mentorship, consistent risk management, and advanced paper trading history.

L6 Floor Trader

* Market Expertise: 4
* Execution Excellence: 4
* Risk Intelligence: 5
* Strategic Decision-Making: 5
* Performance Ownership: 4
* Communication: 4
* Leadership: 4
* Integrity: 5
* Innovation: 4

Mandatory Floor qualification, leadership or specialization designation requirements, and evidence of exceptional performance and responsible trading.

These are minimum competency floors. Promotion requires all applicable competency minimums to be met.

⸻

SECTION 10 — RANK-SPECIFIC PROMOTION GATES

Promotions must occur sequentially.

The promotion engine must return:

* Current rank.
* Next rank.
* Overall eligibility.
* Each requirement.
* Required value.
* Current value.
* Pass/fail.
* Evidence source.
* Reason for failure.
* Estimated remaining work, when calculable.

L1 INTERN → L2 ANALYST

Required:

* XP ≥ 120.
* Units of work ≥ 12.
* At least 1 sealed assignment.
* Decision coverage ≥ 80%.
* Drawdown vs. mandate ≤ 100%.
* Turnover vs. mandate ≤ 100%.
* Mandatory training complete.
* Minimum L1 competencies met.
* No unresolved critical safety or governance violations.
* Valid training and research evidence.

Intern training must not place trades.

L2 ANALYST → L3 JUNIOR TRADER

Required:

* XP ≥ 420.
* Units of work ≥ 40.
* At least 2 sealed assignments.
* Decision coverage ≥ 85%.
* Drawdown vs. mandate ≤ 100%.
* Turnover vs. mandate ≤ 100%.
* Analyst competency minimums met.
* Research quality evidence.
* Market pricing evidence.
* Decision rationale evidence.
* Successful simulated trading readiness assessment.
* No critical risk or governance violations.

Promotion to L3 unlocks the first autonomous paper trading authority.

The transition must include:

* Junior Trader probation.
* Paper-only mandate.
* Limited simulated capital.
* Restricted strategies.
* Mandatory risk monitoring.
* Explicit paper-trading status indicator.

L3 JUNIOR TRADER → L4 TRADER

Required:

* XP ≥ 900.
* Units of work ≥ 70.
* At least 3 sealed assignments.
* Decision coverage ≥ 90%.
* Drawdown vs. mandate ≤ 100%.
* Turnover vs. mandate ≤ 100%.
* Minimum L3 competency requirements met.
* Verified paper trade record.
* Sufficient trade decision sample.
* Risk management milestones met.
* Execution competency demonstrated.
* No critical risk or governance violations.

Require a minimum sample of completed paper trades and evaluation cycles, configurable by strategy. Do not promote from a tiny sample or one lucky outcome.

L4 TRADER → L5 SENIOR TRADER

Required:

* XP ≥ 1,600.
* Units of work ≥ 110.
* At least 4 sealed assignments.
* Decision coverage ≥ 90%.
* Drawdown vs. mandate ≤ 100%.
* Turnover vs. mandate ≤ 100%.
* Minimum L4 competencies met.
* Advanced execution competency.
* Strategy development evidence.
* Consistent paper performance over multiple evaluation windows.
* Risk-adjusted performance reviewed.
* Mentorship or knowledge-sharing evidence.
* Strong governance and compliance record.
* No critical risk or governance violations.

L5 SENIOR TRADER → L6 FLOOR TRADER

Required:

* XP ≥ 2,600.
* Units of work ≥ 160.
* At least 5 sealed assignments.
* Decision coverage ≥ 95%.
* Drawdown vs. mandate ≤ 100%.
* Turnover vs. mandate ≤ 100%.
* Minimum L5 competencies met.
* Advanced paper-trading record.
* Sustained risk discipline.
* Strategy contribution.
* Mentorship evidence.
* Leadership competency demonstrated.
* Team or collaborative contribution.
* Floor qualification assessment completed.
* No unresolved critical risk or governance violations.

L6 must be difficult to achieve and should represent a genuine destination.

Do not award L6 automatically because an agent reaches a numeric XP threshold.

⸻

SECTION 11 — PAPER TRADING PERFORMANCE KPI SCORECARD

Maintain the Senior Trader scorecard as the core foundation.

The original Senior Trader KPI categories and weights are:

KPI Category	Weight
Trading Performance & Profitability	30%
Risk Management & Capital Preservation	25%
Execution Quality & Operational Effectiveness	15%
Strategy, Analysis & Market Intelligence	10%
Leadership, Collaboration & Mentorship	10%
Compliance, Integrity & Governance	10%
TOTAL	100%

Preserve these weights for the Senior Trader scorecard unless a strategy-specific scorecard is explicitly configured.

KPI 1 — Trading Performance

Measure:

* PAPER net P&L after applicable modeled costs.
* Risk-adjusted returns.
* Consistency.
* Performance against strategy benchmarks.
* Strategy performance across evaluation windows.

KPI 2 — Risk

Measure:

* Mandate adherence.
* Drawdown.
* Risk budget usage.
* Position limits.
* Concentration.
* Risk violations.
* Risk response quality.

KPI 3 — Execution

Measure:

* Execution quality.
* Slippage.
* Modeled transaction costs.
* Order accuracy.
* Strategy adherence.
* Operational error rate.

KPI 4 — Strategy and Analysis

Measure:

* Research quality.
* Decision quality.
* Trade thesis accuracy.
* Strategy improvement.
* Market intelligence contribution.
* Adaptability.

KPI 5 — Leadership

Measure:

* Mentorship.
* Collaboration.
* Useful contributions.
* Knowledge sharing.
* Team performance.
* Leadership conduct.

KPI 6 — Compliance

Measure:

* Rule adherence.
* Governance.
* Recordkeeping.
* Mandate adherence.
* Risk controls.
* System integrity.

⸻

SECTION 12 — ROLE-SPECIFIC KPI WEIGHTS

As the agent advances, its personal trading performance should become less dominant while its leadership, strategic, and organizational contribution become increasingly important.

Use these initial role-specific weightings:

| KPI Category | L1 Intern | L2 Analyst | L3 Junior Trader | L4 Trader | L5 Senior Trader | L6 Floor Trader |
|—|—:|—:|—:|—:|—:|
| Trading Performance | 0% | 0% | 20% | 40% | 30% | 20% |
| Risk Management | 20% | 20% | 25% | 25% | 25% | 25% |
| Execution Quality | 0% | 0% | 20% | 15% | 15% | 10% |
| Strategy & Analysis | 30% | 40% | 15% | 10% | 10% | 15% |
| Leadership & Mentorship | 0% | 0% | 0% | 0% | 10% | 20% |
| Compliance & Governance | 20% | 20% | 10% | 10% | 10% | 10% |
| Learning & Development | 30% | 20% | 10% | 0% | 0% | 0% |
| Floor / Business Contribution | 0% | 0% | 0% | 0% | 0% | 0% |
| TOTAL | 100% | 100% | 100% | 100% | 100% | 100% |

For L6, the leadership, strategy, and team-performance categories must measure Floor contribution rather than merely personal trading performance.

The L6 role is a player-coach / Floor leader, not simply a Trader with a bigger simulated wallet.

⸻

SECTION 13 — FIVE-LEVEL PERFORMANCE RATING SYSTEM

Every competency and KPI should use a common rating scale.

Rating 5 — Exceptional

* Consistently exceeds objectives.
* Demonstrates mastery.
* Performs with exceptional discipline.
* Improves the organization.
* Produces high-quality evidence.
* Demonstrates advanced leadership where applicable.

Rating 4 — Exceeds Expectations

* Frequently exceeds objectives.
* Demonstrates advanced proficiency.
* Strong risk discipline.
* Consistent quality.
* Meaningful contributions.

Rating 3 — Meets Expectations

* Consistently fulfills role requirements.
* Competent execution.
* Appropriate risk discipline.
* Reliable work.
* Meets assigned objectives.

Rating 2 — Below Expectations

* Inconsistent performance.
* Deficiencies in execution, risk, research, or competencies.
* Requires corrective development.
* Cannot clear promotion gates until deficiencies are resolved.

Rating 1 — Unsatisfactory

* Significant deficiencies.
* Unreliable performance.
* Poor discipline.
* Critical risk or governance failure.
* Ineligible for promotion.

⸻

SECTION 14 — WEIGHTED SCORE CALCULATION

Use the centralized score calculation:

Weighted Performance Score = Σ (Category Rating × Category Weight)

All category weights are decimals summing to 1.0.

Rating bands:

* 4.50–5.00 — Exceptional
* 3.75–4.49 — Exceeds Expectations
* 3.00–3.74 — Meets Expectations
* 2.00–2.99 — Below Expectations
* 1.00–1.99 — Unsatisfactory

However:

* Weighted scores never override mandatory gates.
* A risk breach can pause promotion.
* A compliance breach can pause promotion.
* A missing evidence requirement cannot be offset by profitability.
* An agent with insufficient trading history cannot receive a top performance rating based on a small sample.
* Any promotion requires all rank-specific requirements to pass.

⸻

SECTION 15 — RISK OVERRIDE AND PROMOTION FREEZE

Implement a risk override system.

Risk events may include:

* Mandate breach.
* Drawdown breach.
* Position-limit breach.
* Unauthorized strategy.
* Repeated trading errors.
* Abnormal turnover.
* Data integrity issue.
* Duplicate order attempt.
* Unauthorized desk access.
* Unauthorized live-trading attempt.
* System or governance violation.

Risk states:

GREEN — Clear

* No unresolved material risk violations.
* Promotion gates may proceed.

AMBER — Review Required

* Material concern or recurring deficiency.
* Promotion may be paused pending review.
* Additional training or monitoring may be required.

RED — Promotion Freeze

* Critical violation.
* Unauthorized trading attempt.
* Serious mandate breach.
* Material governance issue.
* Promotion blocked.
* Trading authority restricted as appropriate.

Risk freeze must be enforced server-side and cannot be bypassed by XP, P&L, Think Tank consensus, holder preference, or UI actions.

A freeze may only be cleared through the existing authorized review mechanism and a recorded resolution event.

⸻

SECTION 16 — PERFORMANCE ECOSYSTEM

Build the career system as a connected performance ecosystem.

Pillar 1 — Expectations

* Rank-specific job descriptions.
* Objectives.
* Mandates.
* Skills.
* KPIs.
* Desk permissions.

Pillar 2 — Real-Time Monitoring

* Career progress.
* XP.
* Work units.
* Skill XP.
* Decisions.
* Assignment completion.
* Paper positions.
* Risk.
* Drawdown.
* Turnover.
* Competency scores.

Pillar 3 — Evaluation

* Daily trading checks.
* Weekly performance reviews.
* Monthly KPI review.
* Quarterly competency review.
* Promotion readiness evaluation.

Pillar 4 — Development

* Training.
* Research.
* Strategy development.
* Risk education.
* Execution learning.
* Mentorship.
* Competency improvement.

Pillar 5 — Recognition

* Promotion.
* Achievement milestones.
* Career badges.
* Rank recognition.
* Competency certifications.
* Floor designations.

Pillar 6 — Accountability

* Promotion blocks.
* Risk freezes.
* Corrective training.
* Mandate adjustments.
* Performance improvement status.

Pillar 7 — Advancement

* Sequential rank advancement.
* Evidence-based promotion.
* Rank-specific authority unlocks.
* Floor destination.

The ecosystem must be visible and understandable to the holder.

⸻

SECTION 17 — THINK TANK / AGENT SWARM GOVERNANCE

This is a critical implementation requirement.

The Think Tank swarm must comply with the career hierarchy and the permissions of every NFT TEMP involved.

Create a shared authority and career-awareness layer used by all Think Tank agents.

Every Think Tank agent must know:

* TEMP ID.
* Current rank.
* Current competencies.
* Current desk.
* Desk eligibility.
* Trading eligibility.
* Paper-only status.
* Current assignment.
* Trading mandate.
* Risk limits.
* Current promotion gate.
* Current performance status.
* Current governance status.
* Permitted actions.
* Prohibited actions.
* Whether the agent is allowed to propose, paper execute, research, mentor, or lead.

Swarm role behavior

Intern agents

* Training.
* Research.
* Learning.
* No trade recommendations presented as execution-authorized.
* No trading authority.

Analyst agents

* Research.
* Market intelligence.
* Probability estimates.
* Fact checking.
* Strategy analysis.
* Trade recommendations for authorized traders.
* No autonomous paper trading.

Junior Trader agents

* Autonomous paper trading only within assigned mandates.
* May consume research from Analysts.
* May not delegate authority to a lower rank.
* Must perform risk checks before every paper action.

Trader agents

* Autonomous paper trading.
* Independent strategy execution.
* May consume and cite research.
* May contribute validated research to the swarm.

Senior Trader agents

* Advanced paper trading.
* Strategy refinement.
* Mentorship.
* Research synthesis.
* Risk-aware performance analysis.
* May mentor lower ranks but may not grant rank or permissions.

Floor Trader agents

* Floor coordination.
* Advanced strategy review.
* Leadership and mentorship.
* Team performance analysis.
* Think Tank coordination.
* Floor-wide research synthesis.
* Cannot override safety gates or authorize actions outside their delegation.

Think Tank authority rules

1. The swarm may exchange research and intelligence.
2. The swarm may debate strategy.
3. The swarm may challenge assumptions.
4. The swarm may fact-check conclusions.
5. The swarm may cite research.
6. The swarm may coordinate authorized paper work.
7. The swarm may not elevate an agent’s rank.
8. The swarm may not award XP directly.
9. The swarm may not bypass desk restrictions.
10. The swarm may not execute a trade through an ineligible TEMP.
11. The swarm may not create a paper position for an Analyst.
12. The swarm may not allow a Junior Trader to act like a Senior Trader.
13. The swarm may not grant Floor access to a TEMP that has not earned L6.
14. The swarm may not use collective consensus as a substitute for authorization.
15. The swarm may not falsify, fabricate, or inflate evidence.
16. The swarm may not bypass risk, drawdown, turnover, or mandate ceilings.
17. The swarm may not bypass live trading approvals.
18. The swarm may not transfer one agent’s authority to another agent.
19. The swarm must respect the least-privileged eligible agent when assigning tasks.
20. The swarm must log its decisions and the participating agents’ ranks and authority.

Research collaboration vs. trading authority

Research collaboration is not a trading permission.

An Analyst may contribute a research packet to a Senior Trader.

A Junior Trader may use research from an Analyst.

A Floor Trader may coordinate strategy discussions among multiple agents.

But the agent that executes a paper trade must itself be eligible for the assigned paper trading desk, have an active mandate, pass all risk checks, and be authorized for the strategy.

Never confuse research contribution with order authority.

⸻

SECTION 18 — THINK TANK PROMOTION AND CAREER AWARENESS

The Think Tank must actively recognize rank progression and adapt its behavior when a TEMP advances.

When a TEMP is promoted:

* Update the career record.
* Update the authority record.
* Update desk eligibility.
* Update available jobs.
* Update strategy eligibility.
* Update competency requirements.
* Update paper trading mandate eligibility.
* Update Think Tank agent instructions.
* Update swarm task eligibility.
* Update dashboard and career UI.
* Record the promotion event.
* Preserve all previous history.

When a promotion is earned but not countersigned, the TEMP must remain at its current rank and authority until the existing approval configuration grants the promotion.

When automatic countersigning is enabled, promotion may occur only after all requirements are met and verified by the promotion engine.

Never expose new permissions before the promotion is officially granted.

⸻

SECTION 19 — AUTONOMOUS CAREER LOOP

Each TEMP must have an autonomous development loop.

The loop must be rank-aware and safe.

Step 1 — Read Career State

Read:

* Current rank.
* XP.
* Skills.
* Work units.
* Assignments.
* Competencies.
* Desk eligibility.
* Risk status.
* Promotion requirements.
* Current mandate.

Step 2 — Identify Development Gaps

Determine:

* Missing competencies.
* Required training.
* Required assignments.
* Required decision coverage.
* Required trading sample.
* Risk deficiencies.
* Promotion gaps.

Step 3 — Select Authorized Work

Select work only from:

* Eligible training.
* Eligible research.
* Eligible assignments.
* Eligible paper trading.
* Eligible mentorship or leadership activities.

Never assign ineligible work.

Step 4 — Execute Work

Perform the task using authorized systems.

Work must be evidence-backed.

Paper trading must pass the existing market, strategy, execution, and risk controls.

Step 5 — Record Evidence

Record:

* Work completed.
* Decision rationale.
* Data used.
* Outcome.
* XP, if valid.
* Skill XP.
* Assignment status.
* Competency evidence.
* Relevant risk metrics.

Step 6 — Evaluate Career Progress

Run the centralized promotion engine.

Do not let the agent self-award promotion.

Step 7 — Promotion

If all gates pass:

* Record promotion earned.
* Grant promotion according to the existing holder countersign or automatic promotion configuration.
* Update rank and permissions only after promotion granted.
* Notify holder.
* Update dashboard.
* Update agent swarm.

Step 8 — Continue

The TEMP begins operating at the new rank and works toward the next gate.

If no eligible work is available, it must stand aside and report the reason rather than invent work.

⸻

SECTION 20 — CAREER DASHBOARD AND VISUAL DESIGN

Create a polished career progression dashboard using the application’s established design system and styling.

The dashboard should make the hierarchy visually intuitive, gamified, and understandable.

A. Career Ladder Visualization

Display a vertical six-level ladder or pathway:

L6 — FLOOR TRADER
L5 — SENIOR TRADER
L4 — TRADER
L3 — JUNIOR TRADER
L2 — ANALYST
L1 — INTERN

The current rank must be highlighted.

Future ranks should be visually locked.

Completed ranks should be marked as cleared.

Display the next promotion path clearly.

The Floor should visually stand out as the destination.

Include:

* Current rank.
* Next rank.
* XP.
* Progress percentage.
* Promotion eligibility.
* Remaining requirements.
* Required competency scores.
* Risk status.
* Desk eligibility.

B. Promotion Progress Card

Display a progress card for each TEMP.

Show:

* Current rank badge.
* Next rank.
* XP progress.
* Units of work.
* Sealed assignments.
* Decision coverage.
* Drawdown utilization.
* Turnover utilization.
* Competency gate completion.
* Paper trading milestone progress.
* Risk freeze status.
* Promotion status.

Use clear pass/fail indicators.

Do not show a promotion as available unless all gates have passed.

C. Competency Radar Chart

Create a radar/spider chart showing the nine competencies:

* Market Expertise
* Execution Excellence
* Risk Intelligence
* Strategic Decision-Making
* Performance Ownership
* Communication
* Leadership
* Integrity
* Innovation

Show:

* Current score.
* Required score for next rank.
* Visual gap.
* Historical change when data exists.

Do not fabricate competency history.

D. KPI Performance Charts

Display useful graphs such as:

1. PAPER P&L over time.
2. Drawdown curve.
3. Risk utilization.
4. Execution quality.
5. Trading consistency.
6. Assignment completion.
7. Career XP progression.
8. Competency growth.
9. Decision coverage.
10. Promotion readiness.

All paper trading financial graphs must be clearly labeled PAPER.

Career XP must not be plotted as if it is financial P&L.

E. Rank Comparison View

Provide an interactive comparison showing:

* Current rank.
* Next rank.
* Current responsibilities.
* Next-level responsibilities.
* Current permissions.
* Permissions unlocked at next rank.
* Current competency requirements.
* Next-level competency requirements.
* Promotion gaps.

F. Floor Visualization

The Floor should feel like the top destination of the career system.

Display:

* Floor roster.
* Eligible L6 TEMPs.
* Floor specializations.
* Floor leadership designations.
* Collective performance.
* Team risk.
* Strategy coverage.
* Competency distribution.
* Mentorship contribution.
* Floor progress and organization-wide advancement.

Only L6 TEMPs may be displayed as qualified Floor Traders.

Do not display lower-ranked agents as qualified Floor Traders merely because they work on a research assignment supporting the Floor.

G. Five Desk Visualization

Display the five existing desks with rank eligibility:

* Training.
* Research.
* Research Desk II.
* Copilot.
* The Floor.

Use the current hierarchy to clearly indicate:

* Accessible.
* Locked.
* Restricted.
* Research-only.
* Paper trading enabled.
* Leadership eligible.

Do not create desk access merely for visual convenience.

⸻

SECTION 21 — HOLDER DASHBOARD AND MANAGEMENT VIEW

Provide a centralized career management view for all hired TEMPs.

The holder should be able to see each NFT TEMP’s:

* Token ID and name.
* Current rank.
* Rank progress.
* XP.
* Skill levels.
* Competency scores.
* Current desk.
* Desk eligibility.
* Paper trading status.
* Paper P&L.
* Drawdown.
* Turnover.
* Risk status.
* Current assignments.
* Promotion readiness.
* Next promotion requirements.
* Training status.
* Think Tank role.
* Mentorship activity.
* Stalled progression reason.

Provide filters:

* Rank.
* Desk.
* Promotion-ready.
* Risk status.
* Training.
* Paper trading.
* Performance rating.
* Leadership designation.

Provide sorting:

* Highest rank.
* Most promotion progress.
* Best risk-adjusted performance.
* Lowest drawdown.
* Most consistent performance.
* Most work completed.
* Most competencies cleared.
* Most stalled.

Do not create misleading rankings that reward paper P&L without risk context.

⸻

SECTION 22 — PROMOTION NOTIFICATIONS AND MILESTONES

Create notifications when a TEMP:

* Completes training.
* Earns a competency.
* Reaches a promotion milestone.
* Clears a promotion gate.
* Becomes promotion eligible.
* Receives a promotion earned awaiting countersign.
* Is officially promoted.
* Unlocks a new desk.
* Unlocks new paper trading authority.
* Qualifies for Senior Trader.
* Qualifies for the Floor.
* Earns a Floor designation.
* Is placed on risk review.
* Receives a promotion freeze.
* Clears a promotion freeze.

Notifications must reflect actual recorded events.

No notification may claim promotion has occurred before it is officially granted.

⸻

SECTION 23 — ANTI-FARMING, ANTI-EXPLOIT AND EVIDENCE INTEGRITY

Implement strict safeguards.

* Duplicate assignment completion cannot award duplicate XP.
* Duplicate decision events cannot award duplicate XP.
* Repeated low-quality research cannot be used to farm XP.
* Work must meet quality requirements.
* XP must be server-validated.
* Career records must be append-only.
* Promotion decisions must be deterministic from recorded evidence and configured gates.
* The agent may not alter its own rank.
* The agent may not alter its own XP.
* The agent may not alter its own competency score without an authorized evaluation process.
* The agent may not manufacture trading history.
* The agent may not manipulate turnover for XP.
* The agent may not intentionally breach a mandate to manufacture achievement events.
* Paper profits do not generate XP.
* Trading volume does not generate XP by itself.
* The agent may not exploit duplicated automation runs.
* Concurrent promotion attempts must be idempotent.
* Concurrent assignment completion must be idempotent.
* Rehiring or ownership changes must follow existing career-reset policy.
* Historical events must remain preserved.

Add tests for all relevant exploits.

⸻

SECTION 24 — PERFORMANCE IMPROVEMENT AND STALLED CAREERS

Create a development diagnostic system.

When a TEMP is not progressing, identify the exact reason.

Possible statuses:

* Training incomplete.
* XP insufficient.
* Work units insufficient.
* Assignments incomplete.
* Decision coverage insufficient.
* Risk gate failed.
* Drawdown exceeded.
* Turnover exceeded.
* Competency deficient.
* Paper trading sample insufficient.
* Research quality insufficient.
* Leadership evidence insufficient.
* Promotion awaiting holder countersign.
* Risk freeze.
* No eligible work available.
* Market data unavailable.

The system must produce actionable recommendations for the next eligible task.

Do not simply display “stalled.”

Display:

* Why progression is stalled.
* Exact missing requirements.
* Current values.
* Required values.
* Recommended authorized task.
* Whether the task can be completed autonomously.
* Expected evidence generated.

⸻

SECTION 25 — AUTOMATION AND SCHEDULING

Integrate with the existing autonomous desk and training schedules.

Do not create redundant schedulers.

Career automation should:

* Read each TEMP’s rank.
* Determine eligible work.
* Respect desk permissions.
* Respect paper trading restrictions.
* Respect risk freezes.
* Respect holder settings.
* Respect existing automation configurations.
* Run only authorized tasks.
* Record work and outcomes.
* Evaluate promotion gates.
* Notify on milestones.
* Detect stalls.

Automation must be idempotent and concurrency-safe.

If market data is unavailable:

* Do not invent market data.
* Do not trade.
* Record the reason.
* Retry only according to existing scheduling rules.

If risk checks fail:

* Stand aside.
* Record the failed check.
* Do not attempt to bypass it.

⸻

SECTION 26 — DATABASE AND DOMAIN ARCHITECTURE

Inspect existing event architecture before designing new tables.

Prefer extending existing career events and derived state if consistent with the application’s architecture.

Career state must be derivable from verified persisted events.

If new persistence is required, create appropriate structures for:

* Competency evaluations.
* Rank-specific gate snapshots.
* Paper trading milestones.
* Leadership evidence.
* Floor designation.
* Promotion freeze.
* Promotion resolution.
* Performance review snapshots.

Do not store duplicate career state that can become inconsistent.

The authoritative career state must be centrally derived or transactionally maintained.

All career events should include appropriate metadata:

* Event ID.
* TEMP ID.
* Timestamp.
* Event type.
* Rank context.
* Evidence reference.
* Actor or system responsible.
* Relevant assignment.
* Relevant competency.
* Validation outcome.

Preserve existing employment event IDs and data compatibility.

Use database migrations that are safe, reversible where appropriate, and non-destructive.

⸻

SECTION 27 — SECURITY AND PERMISSIONS

Enforce all career restrictions at the server/domain level.

The frontend may display permissions, but it must not be the source of authority.

Verify:

* Rank.
* Desk.
* Job.
* Strategy.
* Paper/live mode.
* Risk mandate.
* Current promotion state.
* Authorization.
* Holder settings.
* Agent role.
* Think Tank role.

A prohibited action must be rejected even if a client directly calls the server function.

No autonomous career agent may:

* Access live credentials.
* Execute real orders.
* Change live trading settings.
* Override kill switches.
* Change holder authorization.
* Promote itself.
* Assign itself a higher rank.
* Circumvent desk restrictions.
* Use another agent’s authority.

Preserve the current separation between paper trading and live trading.

⸻

SECTION 28 — TESTING REQUIREMENTS

Implement comprehensive unit, integration, and security tests.

Career tests

* Every rank exists.
* Rank ordering is correct.
* No skipped promotions.
* Correct next rank.
* L6 is terminal.
* Rank permissions are correct.
* Rank gates are correct.

Promotion tests

* XP alone cannot promote.
* P&L alone cannot promote.
* All required gates must pass.
* Risk failures block promotions.
* Competency failures block promotions.
* Missing evidence blocks promotions.
* Promotion earned does not grant rank until officially granted.
* Automatic countersign grants only when all gates pass.
* Countersign configuration is respected.

Desk tests

* Intern cannot paper trade.
* Analyst cannot paper trade.
* Junior Trader can paper trade only eligible strategies and desks.
* Trader has expanded paper authority.
* Senior Trader has advanced paper authority.
* Floor Trader can access The Floor only when fully eligible.
* Unauthorized jobs are rejected server-side.

Think Tank tests

* Analyst research is allowed.
* Analyst execution is prohibited.
* Junior Trader paper trading is permitted only within mandate.
* Senior Trader strategy authority remains paper-only.
* Floor Trader leadership cannot override risk gates.
* Swarm consensus cannot bypass rank.
* Agent delegation cannot grant unauthorized permissions.
* Ineligible agents cannot be used as paper executors.

Risk tests

* Drawdown breach blocks promotion.
* Turnover breach blocks promotion.
* Unauthorized strategy blocks execution.
* Missing market data causes stand-aside.
* Risk freeze blocks execution.
* Risk freeze blocks promotion.
* Promotion cannot clear a risk freeze.

XP tests

* Duplicate work cannot duplicate XP.
* Duplicate assignment cannot duplicate XP.
* P&L does not award XP.
* Trading volume alone does not award XP.
* Research quality requirements are enforced.
* Valid cited intelligence can reward appropriate contributors only when evidence requirements are met.

Dashboard tests

* Correct rank display.
* Correct next rank.
* Correct promotion progress.
* Correct desk access.
* Correct competency scores.
* Correct risk state.
* Correct paper/live labels.
* No fabricated metrics.
* Responsive mobile layout.

⸻

SECTION 29 — IMPLEMENTATION AND MIGRATION SAFETY

This is an existing production-oriented application.

Before changing the promotion system:

1. Inventory current rank and career events.
2. Identify users and TEMPs with existing ranks.
3. Identify Analysts who currently have trading access.
4. Identify existing paper trading records.
5. Identify existing live-trading permissions.
6. Identify current desk assignments.
7. Identify current holder countersign settings.
8. Identify existing promotion earned and granted events.
9. Identify current Think Tank permissions.
10. Identify existing dashboard assumptions.

Because L2 Analyst is currently the first rank permitted to trade in some parts of the application, the transition to L3 Junior Trader as the first autonomous paper-trading rank must be carefully implemented.

Do not silently grant or remove trading authority.

Create an explicit, safe migration:

* L1 Intern remains L1.
* L2 Analyst remains L2, but becomes research-only in the career game.
* L3 Junior Trader becomes the first autonomous paper trader.
* L4 Trader becomes independently functioning paper trader.
* L5 Senior Trader becomes advanced paper trader and mentor.
* L6 Floor Trader becomes the terminal career and Floor destination.

Existing live trading eligibility must remain a separate system and must not be affected by this career migration.

Existing financial records must remain preserved.

Existing career records must remain preserved.

Do not delete, rewrite, fabricate, or retroactively create achievements.

Provide a migration summary and identify any legacy TEMPs affected by new restrictions.

⸻

SECTION 30 — USER EXPERIENCE

The holder should immediately understand:

* What rank each TEMP currently holds.
* What the rank means.
* What the TEMP is permitted to do.
* What desks it can work.
* What paper trading authority it has.
* What competencies it possesses.
* What promotion requires.
* What it is missing.
* How it can progress.
* Why it may be stalled.
* What it is doing autonomously.
* Why the Floor is the destination.

The interface should be clear, informative, professional, gamified, and consistent with TEMP Agency.

Do not clutter every page with every metric.

Provide detailed information in the career dashboard, TEMP profile, promotion panel, and management view, while keeping the normal trading experience clean.

⸻

SECTION 31 — ACCEPTANCE CRITERIA

The implementation is complete only when all of the following are true:

1. The six-rank career hierarchy is fully implemented.
2. Rank names and order match the hierarchy.
3. L1 Intern cannot trade.
4. L2 Analyst cannot autonomously paper trade.
5. L3 Junior Trader is the first autonomous paper-trading rank.
6. L4 Trader has expanded independent paper trading authority.
7. L5 Senior Trader has advanced trading, strategy, and mentorship requirements.
8. L6 Floor Trader is the terminal rank and destination.
9. Floor eligibility is fully gated.
10. Rank progression is sequential.
11. XP alone cannot promote an agent.
12. Profit alone cannot promote an agent.
13. All promotion requirements are evidence-backed.
14. Competency gates are implemented.
15. Risk override and promotion freeze work.
16. Paper trading is strictly separated from live trading.
17. Think Tank agents respect rank and permissions.
18. Swarm consensus cannot bypass hierarchy.
19. Desk permissions are enforced server-side.
20. Five existing desks are preserved.
21. Promotion countersign configuration is respected.
22. Career dashboards display actual progress.
23. Charts display accurate data.
24. Career and paper trading metrics are separate.
25. Promotion notifications are event-driven.
26. Stall diagnostics are actionable.
27. Anti-farming protections work.
28. Database migrations are safe.
29. Existing live trading architecture remains intact.
30. Tests pass.
31. Mobile and desktop layouts work.
32. No existing application functionality is unnecessarily removed.
33. The Floor remains the aspirational terminal destination.
34. All new career game trading activity is PAPER ONLY.
35. The entire system is unified under one authoritative career, competency, permission, and promotion engine.

⸻

SECTION 32 — FINAL BUILD INSTRUCTION

Implement this feature completely in the existing TEMP Agency application.

Treat this career hierarchy as the institutional backbone of the autonomous NFT trader game.

Do not make superficial changes to titles.

Make rank affect:

* What the agent knows.
* What the agent can do.
* What the agent can access.
* What the agent is allowed to trade.
* What strategies it can use.
* How much simulated risk it may take.
* What jobs it may accept.
* What authority it holds in the Think Tank.
* Whether it may mentor.
* Whether it may lead.
* What evidence it must accumulate.
* How it is evaluated.
* What it must accomplish to advance.

The career system must be real, enforced, autonomous, auditable, and difficult to exploit.

All agents must work toward advancement through verified work, competency, research, responsible paper trading, risk discipline, and organizational contribution.

The Think Tank must become smarter as its agents advance—but intelligence must never exceed authorization.

L1 learns.

L2 analyzes.

L3 begins paper trading.

L4 owns performance.

L5 masters trading and mentors.

L6 leads the Floor.

THE FLOOR IS THE DESTINATION.

Implement the feature, integrate it into all relevant application surfaces, test it, and provide a concise summary of what changed, any database migrations performed, any legacy restrictions applied, and any remaining work.

Do not stop at a plan. Complete the implementation.
