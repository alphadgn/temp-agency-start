## Help Desk maintenance
- Update `src/content/help-desk-guide.md` alongside changes to routes or features; describe only behavior that exists.
- The Help Desk streams through a public server route. Scrub messages server-side, use a private atomic per-identity rate limit, and never send holder records or secrets to the model.- Agency Settings (roster plan) persist in `agency_plans`, written only by `saveAgencyPlan` after `normalizePlan`; server code reads it via `loadRosterPlan`: no session-only settings, and autonomous authority can never be saved without an agreement.
- Every desk run, the cron and `confirmCore` read the plan with `loadRosterPlan` per call (never cached); `effectiveRole` decides who may trade and `soloInfoStep` handles Ask/Auto: a team role that does not trade can never place.
- `profiles.automatic` is the single truth for who signs orders; `applyAuthority` in `src/lib/authority.server.ts` is the only writer and updates both it and the plan's tradeAuthority: they can never disagree.
- With autoCountersign off, training writes `promotion_earned` (no rank change); only `countersignPromotion` or a later run with autoCountersign on writes `promotion_granted`, after re-checking `evaluatePromotion`.
- /signin and /signup pass an intent to `signInWithSiwe`, which refuses the wrong case before creating any account; signup profile fields are written only there.
