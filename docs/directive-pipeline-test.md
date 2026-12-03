Relay-to-Cursor pipeline test passed

## Directive notify check, 2026-12-01 (#43), answered 2026-12-03

The production listener is configured. `pushNewDirective` returns `sent` only when `DIRECTIVE_WEBHOOK_URL` and `DIRECTIVE_WEBHOOK_SECRET` are both set and the POST returns ok. `record_directive_notify` is the only writer of `last_notified_at`, and the backfill calls it with success only after that `sent` result. Outbox rows 3, 4, 5, and 6 each have `notify_attempts = 1` and `last_notified_at` set. This note does not record the URL or the secret.

`pollChiefOfStaffRelay` runs `backfillUnnotifiedDirectives` before it reads the thread. The `cron:chief-of-staff-relay` schedule calls that function. `system_events` shows that cron succeeding at 00:00, 06:00, 12:00, and 18:00 UTC on 2026-12-01, and on those same hours through 2026-12-03 12:00 UTC.

Rows 3 and 4 were created pending at 2026-11-30 00:10:00 UTC and recorded exactly one successful notify at 2026-11-30 00:14:11 UTC. `notify_attempts` stayed 1. That is the migration 0060 backfill firing once for a pending row. A recorded success makes `directiveNotifyDue` false, so a later poll does not post again. The same once-then-stop contract is covered by the backfill tests in `src/lib/__tests__/implementation-directives.test.ts` and `src/lib/__tests__/grok-relay.test.ts`. Pending row 6 was notified once and was not posted again.
