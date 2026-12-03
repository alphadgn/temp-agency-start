# LOVABLE / CURSOR IMPLEMENTATION PROMPT — RELAY-TO-CURSOR PIPELINE: AUTOMATIC HANDOFF OF APPROVED DIRECTIVES FROM THE GROK RELAY TO CURSOR, SO NO DIRECTIVE EVER STALLS IN THE THREAD AGAIN

## Role correction — Chief as chief executioner

The Chief of Staff is the chief executioner inside Grokbot. She directs Grokbot, and Grokbot executes. She does not write code herself. Execution runs through Grokbot/Cursor. A directive she issues with `send_message` (`sender: chief_of_staff`, `kind: implementation_directive`, a new `request_id`) writes one `implementation_directives` row. That row is the command. It does not require a Muse relay message or a human gate. She never claims implementation until Grokbot has completed and verified it. She owns stale rows. When she directs a close, Grokbot calls `update_directive_status` on the holder MCP. Duplicates close as `failed`. There is no delete status. Her relay tools do not receive `update_directive_status`. The sections below that describe the 2026-11-29 build keep their history. Where they state her current role, this correction replaces research-only acknowledgement.

## 0. WHY THIS EXISTS — THE DIAGNOSIS (READ FIRST)

On 2026-11-29 TheRon asked why approved updates sent through the Grok relay never become code. The answer was found by reading the backend code. The pipeline as built ends at the relay thread. There is no handoff to Cursor anywhere in the application. Every fact below was verified against the code on 2026-11-29.

### 0.1 What the pipeline does today (verified)

1. Muse sends an approved message to the relay (`send_message`, `approved=true`, `approval_note`, unique `request_id`) on thread `"main"`. It is stored as a row in `grok_relay_messages` (`src/lib/grok-relay-store.server.ts`; columns `id, thread, sender, body, kind, request_id, reply_to, cycle_id, approval_note, created_at`). Duplicate `request_id` values are rejected by the unique constraint (error `23505` returns the stored row).
2. The Chief of Staff poller (`src/lib/chief-of-staff-relay-poll.server.ts`, run by `POST /api/public/cron/chief-of-staff-relay` at `0 0,6,12,18 * * *` UTC) reads unanswered Muse messages via `read_messages`, calls xAI (`src/lib/grok-reply.server.ts`: `POST https://api.x.ai/v1/chat/completions`, model `GROK_RELAY_MODEL || "grok-4.7"`, 45s timeout, `max_tokens` 3000), and posts the text reply back to the thread with `send_message` (`sender: "chief_of_staff"`, `reply_to` = the Muse message id). Then it stops. `maxPerRun` is 5. Its cursor is stored in `service_config` under `chief_of_staff_relay_last_id:<thread>`.
3. On 2026-11-29 the Chief's instructions were research-only acknowledgement, with no execution tools. That role is replaced. `GROK_RESEARCH_INSTRUCTIONS` now makes her the chief executioner inside Grokbot: she directs, Grokbot executes, she does not write code herself, and she never claims implementation until Grokbot has completed and verified it. She still never places, approves or cancels trades, changes trading state, or accesses credentials.
4. That is the whole pipeline. Nothing in the app reads a Chief reply or a Muse directive and sends it to Cursor, writes a file, opens a task, calls a webhook, or touches the repo.

### 0.2 The three concrete gaps

- **Gap 1 — No outbox.** After the Chief replies in the thread, the directive has nowhere to go. There is no queue, table, file, or task holding approved implementation work. The thread is a chat log, not a work queue.
- **Gap 2 — Cursor cannot see the work.** The MCP server Cursor connects to (`tempagency.wtf/mcp`, route `src/routes/mcp.ts`, definition `src/lib/mcp/index.ts`) exposes exactly four read-only tools: trading state, trade proposals, strategies, employment record (`src/lib/mcp/tools/read.ts`). It does not expose the relay thread, Muse's guidance, or any pending work. A Cursor agent on that server has no way to pick up a directive even if it wanted to. (The relay MCP at `/api/public/grok-relay-mcp` does expose the thread, but it is a separate bearer-token server for Muse and the Chief, not the holder MCP Cursor uses.)
- **Gap 3 — No Cursor link exists in the code at all.** The word "Cursor" (the editor) appears nowhere in the application code or the live repository. There is no `.github` workflows directory, no Cursor-authored commit, and no automation that bridges the app to Cursor. The only "Grok" in the backend is the xAI API call that produces the Chief's text replies. There is no separate "Grokbot" entity in the app.

### 0.3 What this prompt builds

A closed, automatic loop: **Muse → relay → outbox → Cursor (via the holder MCP server) → GitHub commit → Lovable build → verified.** Once built, an approved directive flows end to end with no manual re-send, re-paste, or re-explanation by TheRon or by Muse, and no directive can silently stall: every directive has a visible status, and a stalled one escalates on its own.

### 0.4 Hard rules for this build (do not break them)

- **House rules for the relay stay in force** (`src/lib/mcp/grok-relay/AGENTS.md`): relay tools stay behind the route's independent bearer check. A Muse `send_message` with an explicit approval attestation claims a unique `request_id` and calls xAI. A Chief `implementation_directive` claims a `request_id`, writes one outbox row, and does not call xAI. Relay message records stay immutable. Duplicate retries return the stored result, never a duplicate research call.
- **The Chief is the chief executioner inside Grokbot.** She directs by writing one outbox row. She does not write code herself. Execution runs through Grokbot/Cursor. Her relay tools do not include `update_directive_status`.
- **Research guidance flow is untouched.** The Chief keeps reviewing Think Tank setups exactly as today. Muse implementation directives stay a separate lane beside that research. A Chief command is a third lane on the same outbox.
- **Muse approval still gates Muse directives.** An implementation directive from Muse enters the outbox only as an approved Muse message (`approved=true`, `approval_note`, unique `request_id`). A Chief directive does not pass through Muse or a human gate. Her directive is sufficient authority to act.
- **Trading boundaries unchanged.** Nothing here places, approves, or cancels trades, changes trading state, or touches credentials.
- **No new manual step.** If any step in the finished loop needs a person to re-send, re-paste, re-explain, or manually check a directive, that step is not done.

## 1. THE DESIGN — DIRECTIVE OUTBOX

### 1.1 The two lanes

Every approved Muse message is one of two kinds:

- **Research guidance** (today's behavior, unchanged): the Chief reads it, applies it when reviewing setups and guiding the researcher and checkers, and replies in the thread.
- **Implementation directive** (new): an approved Muse message that instructs code or build work. It goes to the outbox and on to Cursor. The Chief still replies in the thread, but only to acknowledge receipt and state the outbox status — never to claim implementation.

Distinguish the lanes at send time: extend the Muse `send_message` path (`src/lib/mcp/grok-relay/tools/send-message.ts`, shape `sendMessageToolShape` in `src/domain/grok-relay.ts`, service `sendApprovedGrokMessage` in `src/lib/grok-relay-service.server.ts`) so an approved message can carry an implementation-directive marker (a new `kind` value, e.g. `kind: "implementation_directive"`). Same approval attestation, same `request_id` uniqueness, same immutable storage. No marker, no outbox entry: an unmarked approved message stays research guidance.

### 1.2 The outbox table — `implementation_directives`

New Supabase table. Do not add status columns to `grok_relay_messages`: the relay log stays immutable.

| Column | Type / constraint |
|---|---|
| `id` | bigint identity, primary key |
| `request_id` | text, unique, not null — the relay message's `request_id`; the dedupe key |
| `source_message_id` | bigint, not null — `grok_relay_messages.id` of the Muse message |
| `thread` | text, default `'main'` |
| `title` | text — short title, derived from the directive (first line or an explicit title field if the send path carries one) |
| `body` | text, not null — the full directive text |
| `status` | text, check constraint: `pending`, `picked_up`, `implemented`, `verified`, `failed` |
| `commit_sha` | text, nullable — the commit that implemented it |
| `last_error` | text, nullable — reason for the latest failure |
| `attempts` | integer, default 0 — times it has gone `failed` → `pending` |
| `created_at` | timestamptz, default now |
| `updated_at` | timestamptz, default now, updated on every transition |
| `picked_up_at`, `implemented_at`, `verified_at` | timestamptz, nullable — set on the matching transition |

Status transitions, enforced server-side in one function (no transition is valid unless listed here):

- `pending` → `picked_up` → `implemented` → `verified`
- any status → `failed`
- `failed` → `pending` (retry; increments `attempts`)

All other transitions are rejected. There is exactly one outbox row per `request_id`, ever. Insert is idempotent: on `request_id` conflict, return the existing row and do nothing.

### 1.3 The writer — who puts directives in the outbox

When an approved Muse message with the implementation-directive marker is stored (in `sendApprovedGrokMessage`) or first seen by the poller (`pollChiefOfStaffRelay`), insert one outbox row for it. Pick one place and do it there only — the send path is preferred, because the directive is known to be approved at that moment; if the send path cannot see the marker, do it in the poller when it first reads the message. Either way: one row, idempotent on `request_id`, no xAI call is made for this step (writing the outbox is bookkeeping, not research).

### 1.4 The Chief's role

`GROK_RESEARCH_INSTRUCTIONS` (`src/domain/grok-relay.ts`) states the chief-executioner role. She directs Grokbot and Grokbot executes. She does not write code herself. Execution runs through Grokbot/Cursor. She never claims implementation until Grokbot has completed and verified it.

When a Muse message is an implementation directive, she still acknowledges receipt, states the outbox id and status, and states that implementation is done by Grokbot through the outbox. She does not claim code was written, filed, amended, or deployed, and she does not claim a build result she did not observe. That reply is the audit trail in the thread. The outbox row is the source of truth for status.

A command she issues herself is `send_message` with `sender: chief_of_staff`, `kind: implementation_directive`, and a new `request_id`. The relay row is stored as kind `message` because the relay kind check has no directive value. The outbox row is the command.

### 1.5 The reader — expose the outbox on the holder MCP server

Add tools to the holder MCP server (`src/lib/mcp/index.ts`, route `src/routes/mcp.ts`) — the server Cursor already connects to. Same OAuth trust boundary and auth as the existing four tools. Do not touch the relay MCP server or its bearer auth.

- **`list_pending_directives`** (read-only): returns directives in `pending` or `failed` status, oldest first, with `request_id`, `title`, `body`, `status`, `created_at`, `attempts`. Cap the page (e.g. 20) and include a total count.
- **`get_directive`** (read-only): one directive by `request_id`, full row.
- **`update_directive_status`** (write, holder identity only): arguments `request_id`, `status`, optional `commit_sha`, optional `note`. Validates the transition against the table in §1.2, sets the matching timestamp, writes `note` into `last_error` when the new status is `failed`, and returns the updated row. Rejects anything else. This is the only write tool added to the holder MCP server, and it writes only to `implementation_directives` — nothing else.

### 1.6 The Cursor side — standing agent rule (to be placed in Cursor)

This part lives in TheRon's Cursor setup, not in this repo. Write the rule below into Cursor's agent rules (or equivalent standing instructions) verbatim, so the Cursor agent does the same thing every time without being told again:

> "TEMP Agency directive rule. On a schedule (at least every 30 minutes while working, and whenever asked), call `list_pending_directives` on the tempagency.wtf MCP server. For the oldest pending directive: (1) call `update_directive_status` to `picked_up`. (2) Implement it in the repo exactly as the directive body instructs, running the project's tests; do not substitute a different approach and do not mark anything done that the tests do not cover. (3) Open a pull request against `main` from your working branch. A Cursor cloud agent cannot push to `main` directly — do not attempt a direct push to `main`, and do not substitute any other branch, destination, or mechanism. Every commit on the pull request carries the directive's `request_id` in its message. Merge the pull request into `main` once checks pass. Do not leave the pull request open and unmerged — an open pull request is not done, and the directive stays open until the merge lands. (4) Call `update_directive_status` to `implemented` with the merge commit SHA. Do not mark `implemented` when the pull request is merely opened. (5) Check the Lovable preview / live build for the change; only when the change is visible there, call `update_directive_status` to `verified`. Never mark `verified` on commit or merge alone. Never implement a directive already `implemented` or `verified` — dedupe by `request_id`. If you cannot implement it, call `update_directive_status` to `failed` with the reason, and do not retry it yourself."

Push mechanism — do not deviate: the repo's established pattern for Cursor cloud agents is pull request, then merge into `main`. Every prior Cursor agent contribution to this repo arrived as a pull request, never as a direct commit to `main`. Follow that mechanism exactly.

### 1.7 The closer — stale directives escalate on their own

In the poller run (`pollChiefOfStaffRelay`, which already runs 4x daily), add one check after the reply loop: any outbox row that has been `pending` for more than 12 hours, or has `attempts >= 2`, gets a thread message (via the existing `send_message` path, sender `chief_of_staff`, a distinct kind such as `escalation`) stating the `request_id`, title, age, and status. That message is what Muse's existing monitoring surfaces to TheRon — a stalled directive is a pipeline failure, not a negative research report, so it is alerted, not logged silently. A directive that has been `implemented` but not `verified` for more than 24 hours escalates the same way. Escalation never re-sends the directive and never duplicates the outbox row.

### 1.8 What "done" means

A directive is closed only when its outbox status is `verified` — meaning the change is visible in the live build (Lovable preview or tempagency.wtf). `implemented` (code committed) is not done. A commit with no visible change is a failed verification, not a completion. The outbox status is the only source of truth; thread replies, commit messages, and chat claims are not.

## 2. FIRST DIRECTIVE THROUGH THE NEW PIPELINE

Once this pipeline ships, the first directive to flow through it is the career ladder specification already in the repo: `lovable-career-ladder-l1-l6-2026-11-28.md` at the repo root (committed 2026-11-29 as `cd56dc7`; 2,321 lines; nine-competency engine, Senior Trader KPI scorecard 30/25/15/10/10/10, super admin scorecard formula illustration with the 3.85 worked example, auto-file on Chief pass, Chief amendment path). It must be re-sent as an implementation directive with a **new** `request_id` — never reuse the burned request ids from the earlier relay sends. The directive body points at the file by path and instructs Cursor to implement it per its phased plan, with tests passing at each phase.

Before the career ladder goes through, run one trivial end-to-end directive through the pipeline (e.g. a comment-only or docs-only change) and confirm every hop: relay → outbox row → `list_pending_directives` visible to Cursor → `picked_up` → pull request opened against `main` with the `request_id` in the commit messages → merged into `main` → `implemented` with the merge SHA → visible in the build → `verified`. Only then send the career ladder.

## 3. PHASES, TESTS, ACCEPTANCE

### Phase 1 — Outbox + writer
- Migration for `implementation_directives` with the columns, unique `request_id`, and status check constraint in §1.2.
- Writer in the send path (preferred) or the poller; idempotent insert; no xAI call.
- Tests: duplicate `request_id` insert returns the existing row and creates no second row; unmarked approved messages create no outbox row; invalid status transitions are rejected. Extend `src/lib/__tests__/grok-relay.test.ts`; do not break existing tests.

### Phase 2 — MCP tools
- Add `list_pending_directives`, `get_directive`, `update_directive_status` to `src/lib/mcp/index.ts` (tools in `src/lib/mcp/tools/`), same OAuth boundary as the existing tools.
- Tests: unauthenticated calls rejected; read tools return only `pending`/`failed` (list) or the exact row (get); status tool enforces the transition table and rejects anything else; the status tool cannot write to any other table.

### Phase 3 — Chief reply + escalation + end-to-end
- Append the §1.4 clause to `GROK_RESEARCH_INSTRUCTIONS`; verify the Chief's reply for a directive states outbox id and status and claims no implementation.
- Add the §1.7 staleness check to the poller run; verify a stale pending directive produces exactly one escalation message per run (no duplicates, no re-send of the directive).
- End-to-end test per §2 with a trivial directive; confirm every hop and every status timestamp.

### Acceptance criteria (all must hold)
1. An approved implementation directive sent by Muse appears as one outbox row within one poll cycle, with status `pending`, and no duplicate row ever appears for the same `request_id`.
2. `list_pending_directives` on the holder MCP server returns it; the Chief's thread reply names its outbox id and status and claims no implementation.
3. A Cursor agent following §1.6 can pick it up, implement it, open a pull request against `main` with the `request_id` in the commit messages, merge it into `main`, and move it to `implemented` with the merge SHA.
4. The change is visible in the live build before the row reaches `verified`; `verified` is never set on commit alone.
5. A directive left `pending` for over 12 hours produces an escalation message in the thread, exactly once per poll run, without duplicating the directive or the outbox row.
6. Research guidance flow is unchanged: a normal approved research message still gets a Chief research reply and creates no outbox row.
7. All existing grok-relay tests pass, and the relay house rules in `src/lib/mcp/grok-relay/AGENTS.md` still hold.

## 4. FILES TO TOUCH (AND NOT TOUCH)

**Touch:** `src/domain/grok-relay.ts` (Chief instruction clause; send shape for the directive marker); `src/lib/grok-relay-service.server.ts` (writer in `sendApprovedGrokMessage`, if the send path is chosen); `src/lib/chief-of-staff-relay-poll.server.ts` (writer fallback; staleness check); `src/lib/mcp/index.ts` + new files under `src/lib/mcp/tools/` (the three outbox tools); a Supabase migration for `implementation_directives`; `src/lib/__tests__/grok-relay.test.ts` and new tests for the outbox tools.

**Do not touch:** the relay MCP server's auth or trust boundary (`src/routes/api/public/grok-relay-mcp.ts`); the immutable `grok_relay_messages` table and its store (`src/lib/grok-relay-store.server.ts`); the Think Tank cycle/report code; any trading, order, or strategy-execution code. The chief-executioner correction replaces the old limit on `GROK_RESEARCH_INSTRUCTIONS`. `update_directive_status` stays off the relay tools.

## 5. OPEN POINTS THE BUILDER MUST CONFIRM BEFORE CODING

1. Writer placement: send path (`sendApprovedGrokMessage`) or poller (`pollChiefOfStaffRelay`)? Send path is preferred; confirm it can see the directive marker, otherwise use the poller.
2. The exact `kind` value and send-shape field for the implementation-directive marker, per `sendMessageToolShape` in `src/domain/grok-relay.ts`.
3. Whether the holder MCP server's existing OAuth identity is sufficient for `update_directive_status`, or whether the status tool needs an additional check — confirm against how the existing tools authenticate.
4. The Cursor rule in §1.6 must be placed in TheRon's Cursor setup by TheRon (it lives outside this repo); the builder should deliver it as paste-ready text alongside the code, and confirm where it was placed.

**Delivery rule for this prompt:** this specification is a build instruction, not buildable code. Committing this file to the repo does not implement it — a `.md` file synced into Lovable is a document, not a build. It must be implemented by Cursor (via §1.6, once the pipeline exists — chicken-and-egg for the first build, so the first implementation of this prompt is done by the builder reading it directly) or by Lovable's Build-mode agent given this file. Do not claim it is implemented because the file exists.
