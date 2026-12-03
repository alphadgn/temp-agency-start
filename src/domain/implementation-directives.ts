/** Implementation-directive outbox. Pure rules only: no database, no model call, no trading. */

export const DIRECTIVE_STATUSES = ["pending", "picked_up", "implemented", "verified", "failed"] as const;
export type DirectiveStatus = (typeof DIRECTIVE_STATUSES)[number];

export const DIRECTIVE_PENDING_STALE_MS = 12 * 60 * 60 * 1000;
export const DIRECTIVE_IMPLEMENTED_STALE_MS = 24 * 60 * 60 * 1000;
/** A pending row with no successful notify is retried at most this often. */
export const DIRECTIVE_NOTIFY_INTERVAL_MS = 60 * 60 * 1000;
export const DIRECTIVE_LIST_LIMIT = 20;

export interface ImplementationDirective {
  id: number;
  request_id: string;
  source_message_id: number;
  thread: string;
  title: string | null;
  body: string;
  status: DirectiveStatus;
  commit_sha: string | null;
  last_error: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
  picked_up_at: string | null;
  implemented_at: string | null;
  verified_at: string | null;
  /** Set only after the listener POST returns ok. */
  last_notified_at?: string | null;
  /** Set on every attempt, including a failed POST, so retries stay hourly. */
  last_notify_attempt_at?: string | null;
  notify_attempts?: number;
}

export interface DirectiveDraft {
  request_id: string;
  source_message_id: number;
  thread: string;
  title: string;
  body: string;
  created_at?: string;
}

export interface DirectiveTransitionInput {
  request_id: string;
  status: DirectiveStatus;
  commit_sha?: string;
  note?: string;
}

/** Insert result. `inserted` is false when request_id already had a row. */
export type DirectiveInsertResult = ImplementationDirective & { inserted: boolean };

/** The only outbox port. Insert is idempotent on request_id. Transitions go through one function. */
export interface DirectiveOutbox {
  insert(draft: DirectiveDraft): Promise<DirectiveInsertResult>;
  byRequestIds(ids: readonly string[]): Promise<ImplementationDirective[]>;
  escalationCandidates(now: Date): Promise<ImplementationDirective[]>;
  listPending(limit: number): Promise<{ total: number; rows: ImplementationDirective[] }>;
  get(requestId: string): Promise<ImplementationDirective | null>;
  transition(input: DirectiveTransitionInput, now: Date): Promise<ImplementationDirective>;
  /** Pending rows that still need a listener POST. */
  pendingUnnotified(now: Date): Promise<ImplementationDirective[]>;
  /** Records one attempt. `sent` sets last_notified_at. Does not change status. */
  recordNotify(requestId: string, at: string, sent: boolean): Promise<void>;
}

const NEXT: Record<DirectiveStatus, readonly DirectiveStatus[]> = {
  pending: ["picked_up", "failed"],
  picked_up: ["implemented", "failed"],
  implemented: ["verified", "failed"],
  verified: ["failed"],
  failed: ["pending", "failed"],
};

export function isDirectiveStatus(value: string): value is DirectiveStatus {
  return (DIRECTIVE_STATUSES as readonly string[]).includes(value);
}

/** First line of the directive, trimmed. The send path has no separate title field. */
export function directiveTitleFromBody(body: string): string {
  const first = body.split(/\r?\n/, 1)[0]?.trim() ?? "";
  return first.slice(0, 500);
}

export function directiveTransitionAllowed(from: DirectiveStatus, to: DirectiveStatus): boolean {
  return NEXT[from].includes(to);
}

/**
 * The one transition function. pending → picked_up → implemented → verified,
 * any status → failed, and failed → pending (increments attempts).
 * `implemented` requires a commit SHA. Every other transition is rejected.
 */
export function applyDirectiveTransition(
  row: ImplementationDirective,
  input: Pick<DirectiveTransitionInput, "status" | "commit_sha" | "note">,
  nowIso: string,
): ImplementationDirective {
  if (!directiveTransitionAllowed(row.status, input.status)) {
    throw new Error("Invalid directive transition");
  }
  const sha = input.commit_sha?.trim() ?? "";
  if (input.status === "implemented" && sha.length === 0) {
    throw new Error("implemented requires commit_sha");
  }
  const failedToPending = row.status === "failed" && input.status === "pending";
  return {
    ...row,
    status: input.status,
    commit_sha: input.status === "implemented" ? sha : row.commit_sha,
    last_error: input.status === "failed" ? (input.note?.trim() || null) : row.last_error,
    attempts: failedToPending ? row.attempts + 1 : row.attempts,
    updated_at: nowIso,
    picked_up_at: input.status === "picked_up" ? nowIso : row.picked_up_at,
    implemented_at: input.status === "implemented" ? nowIso : row.implemented_at,
    verified_at: input.status === "verified" ? nowIso : row.verified_at,
  };
}

/** Pending longer than 12h, attempts >= 2, or implemented and unverified longer than 24h. */
export function directiveNeedsEscalation(row: ImplementationDirective, nowMs: number): boolean {
  if (row.attempts >= 2) return true;
  if (row.status === "pending") {
    return nowMs - Date.parse(row.updated_at) > DIRECTIVE_PENDING_STALE_MS;
  }
  if (row.status === "implemented" && row.verified_at === null) {
    const since = Date.parse(row.implemented_at ?? row.updated_at);
    return nowMs - since > DIRECTIVE_IMPLEMENTED_STALE_MS;
  }
  return false;
}

export function directiveStallStartedAt(row: ImplementationDirective): string {
  if (row.status === "implemented" && row.implemented_at) return row.implemented_at;
  return row.updated_at;
}

export function formatDirectiveAge(ms: number): string {
  const clamped = Math.max(0, Math.floor(ms));
  const hours = Math.floor(clamped / 3_600_000);
  const minutes = Math.floor((clamped % 3_600_000) / 60_000);
  return `${hours}h ${minutes}m`;
}

/** Stall notice. States request_id, title, age and status. Does not repeat the directive body. */
export function directiveEscalationBody(row: ImplementationDirective, nowMs: number): string {
  const age = formatDirectiveAge(nowMs - Date.parse(directiveStallStartedAt(row)));
  const title = row.title ?? "";
  return `Escalation: request_id ${row.request_id}. Title: ${title}. Age: ${age}. Status: ${row.status}. The directive was not re-sent and the outbox row was not duplicated.`;
}

/** Chief acknowledgement for a Muse directive. Names the outbox id and status and claims no implementation. */
export function chiefDirectiveAcknowledgement(row: Pick<ImplementationDirective, "id" | "status">): string {
  return `Received. Outbox #${row.id}, status ${row.status}. Implementation is done by Grokbot through the outbox. No code was written, filed, amended, or deployed, and no build result was observed.`;
}

export function isPendingListStatus(status: DirectiveStatus): boolean {
  return status === "pending" || status === "failed";
}

/**
 * Pending, never successfully notified, and not attempted in the last hour.
 * A recorded success stops further posts. A failed attempt waits out the hour.
 */
export function directiveNotifyDue(
  row: Pick<ImplementationDirective, "status" | "last_notified_at" | "last_notify_attempt_at">,
  nowMs: number,
): boolean {
  if (row.status !== "pending") return false;
  if (row.last_notified_at) return false;
  const attempt = row.last_notify_attempt_at ? Date.parse(row.last_notify_attempt_at) : NaN;
  if (Number.isFinite(attempt) && nowMs - attempt < DIRECTIVE_NOTIFY_INTERVAL_MS) return false;
  return true;
}
