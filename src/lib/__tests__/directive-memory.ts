import {
  applyDirectiveTransition,
  directiveNeedsEscalation,
  directiveNotifyDue,
  isPendingListStatus,
  type DirectiveDraft,
  type DirectiveOutbox,
  type DirectiveTransitionInput,
  type ImplementationDirective,
} from "@/domain/implementation-directives";

/** In-memory outbox. Insert is idempotent. The only write is a transition of this table. */
export function memoryDirectiveOutbox(clock: () => Date = () => new Date()): DirectiveOutbox & { rows: ImplementationDirective[]; writes: string[] } {
  const rows: ImplementationDirective[] = [];
  const writes: string[] = [];
  return {
    rows,
    writes,
    async insert(draft: DirectiveDraft) {
      const existing = rows.find((row) => row.request_id === draft.request_id);
      if (existing) return { ...existing, inserted: false };
      const at = draft.created_at ?? clock().toISOString();
      const row: ImplementationDirective = {
        id: rows.length + 1,
        request_id: draft.request_id,
        source_message_id: draft.source_message_id,
        thread: draft.thread,
        title: draft.title,
        body: draft.body,
        status: "pending",
        commit_sha: null,
        last_error: null,
        attempts: 0,
        created_at: at,
        updated_at: at,
        picked_up_at: null,
        implemented_at: null,
        verified_at: null,
      };
      rows.push(row);
      writes.push("implementation_directives");
      return { ...row, inserted: true };
    },
    async byRequestIds(ids) {
      const wanted = new Set(ids);
      return rows.filter((row) => wanted.has(row.request_id));
    },
    async escalationCandidates(now) {
      return rows.filter((row) => directiveNeedsEscalation(row, now.getTime()));
    },
    async listPending(limit) {
      const matching = rows.filter((row) => isPendingListStatus(row.status)).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id);
      return { total: matching.length, rows: matching.slice(0, limit) };
    },
    async get(requestId) {
      return rows.find((row) => row.request_id === requestId) ?? null;
    },
    async transition(input: DirectiveTransitionInput, now) {
      const index = rows.findIndex((row) => row.request_id === input.request_id);
      const current = rows[index];
      if (!current) throw new Error("Directive not found");
      const next = applyDirectiveTransition(current, input, now.toISOString());
      rows[index] = next;
      writes.push("implementation_directives");
      return next;
    },
    async pendingUnnotified(now) {
      return rows.filter((row) => directiveNotifyDue(row, now.getTime()));
    },
    async recordNotify(requestId, at, sent) {
      const row = rows.find((item) => item.request_id === requestId);
      if (!row || row.status !== "pending") return;
      row.notify_attempts = (row.notify_attempts ?? 0) + 1;
      row.last_notify_attempt_at = at;
      if (sent) row.last_notified_at = at;
      writes.push("implementation_directives");
    },
  };
}
