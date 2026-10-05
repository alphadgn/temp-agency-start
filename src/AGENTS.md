## Help Desk maintenance
- Update `src/content/help-desk-guide.md` alongside changes to routes or features; describe only behavior that exists.
- The Help Desk streams through a public server route. Scrub messages server-side, use a private atomic per-identity rate limit, and never send holder records or secrets to the model.- Agency Settings (roster plan) persist in `agency_plans`, written only by `saveAgencyPlan` after `normalizePlan`; server code reads it via `loadRosterPlan`: no session-only settings, and autonomous authority can never be saved without an agreement.
