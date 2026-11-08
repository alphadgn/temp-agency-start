# Holder tutorials, suggestion workflow and homepage fixes

## Confirmed experience
- Use an interactive, frame-by-frame modal carousel, not a tour that highlights the current screen.
- Put **Tutorial paper trade** and **Tutorial live** at the top of Help Desk choices. Clicking either opens its visual tutorial directly, without sending a chat question.

## 1. First-time tutorials
- Offer Paper and Live paths on first successful holder sign-in. Include illustrated frames, Back, Next, step count, Skip and Finish.
- Paper frames cover hiring a TEMP, selecting a strategy, Research / Fact-check / QC, Trade paper and finding its results.
- Live frames cover connecting a venue, confirming actual balances, reviewing qualification and limits, the existing Go live confirmation, Automatic and Pause / Stop.
- Save onboarding progress per holder; tutorials remain available from Help Desk afterward. Advancing a frame never changes settings or places a trade.

## 2. Complete suggestion cycle
- Use a genuinely observed market opportunity and preserve its observation time and source. If none qualifies, record the reason rather than invent one.
- Record Research, Fact-check and QC against the same exact configuration, showing evidence, missing data and the outcome of each stage.
- Use the existing Trade paper decision to create an independent paper candidate, with duplicate protection and no changes to an armed live strategy.
- Show the opportunity, stage results, paper decision and subsequent candidate status on Daily risk review. A paper fill appears only if real market observations satisfy entry conditions; accepting a suggestion is not a fill.
- Missing holdout, walk-forward or other qualification evidence remains a live blocker, not a fabricated pass.

## 3. Wallet-gated balance confirmation
- Keep the verified-wallet holder gate intact. Add a read-only confirmation view of connected venues' actual balances, available funds, source and read time.
- Unknown or disconnected balances show their reason and cannot be confirmed as a number.
- Bind confirmation to the holder and venue. Re-read balances and all existing safety checks at live activation and placement; confirmation never substitutes for fresh funds checks.
- Integrate with the existing Go live flow, without adding another way to enable live trading. Unsupported or unqualified suggestions remain blocked.

## 4. One strategy choice per TEMP and cycle
- Show the selected strategy clearly and grey out competing choices for that TEMP's current cycle, while keeping settings and history readable.
- Persist and enforce one selection for each TEMP/cycle; concurrent clicks cannot create two choices. Make changing the choice an explicit action before the cycle starts, and unlock when the cycle ends.
- Preserve the current single armed live strategy per holder. Per-TEMP paper selection must not silently replace that live rule or arm additional live strategies.
- Existing open positions retain their own saved exit plan, regardless of later selections.

## 5. Notification bubbles
- Place unread bubbles on the bottom edge of the Daily risk review icon, clear of labels and other floating controls on mobile.
- Open the corresponding unread notices when clicked. Mark individual notices read when viewed and refresh counts from the same notification feed.
- Keep severity colours and prevent multiple bubbles from overlapping.

## 6. Signed-in homepage order and trade summary
- Place the holder's agent roster above My Agent's Performance. Keep both private to signed-in holders.
- Show one trade per TEMP: the most recently opened trade if any remain open, otherwise the most recent completed trade. Show an honest empty state for agents without trades.
- Keep the performance chart's underlying history intact; limit only the homepage trade rows. Preserve the full history on Employment Record and other history pages.

## Technical approach
- Reuse Help Desk and the existing dialog/Button components; mount one shared tutorial controller and use existing TEMP artwork plus purpose-built illustrations.
- Extend the existing review decision and research records rather than create a parallel paper execution engine.
- Use the shared venue balance readers and existing Go live readiness/activation path. All writes remain owner-scoped server operations with append-only decision records.
- Add focused tests for first-time tutorial progress, exclusive TEMP/cycle selection, duplicate decisions, real-balance confirmation blockers and newest-open/most-recent trade selection.
- Update the Help Desk guide, project architecture rules and roadmap alongside implementation.

## Verification and boundaries
- Verify the full suggestion-to-paper flow with a real wallet-verified holder session and read the result back through Daily risk review. Do not bypass the wallet gate or claim completion from a signed-out check.
- Check tutorials, homepage ordering, single-trade summaries and notification opening at phone and desktop widths.
- If a holder session, real opportunity or historical evidence is unavailable, state the precise blocker and leave that end-to-end check incomplete.
- No publishing, real orders, changes to existing live settings or secrets handling during this work. Existing protective exits remain untouched.