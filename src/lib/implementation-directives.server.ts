import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  DIRECTIVE_LIST_LIMIT,
  DIRECTIVE_STATUSES,
  applyDirectiveTransition,
  directiveNeedsEscalation,
  directiveNotifyDue,
  directiveTitleFromBody,
  isPendingListStatus,
  type DirectiveDraft,
  type DirectiveInsertResult,
  type DirectiveOutbox,
  type DirectiveTransitionInput,
  type ImplementationDirective,
} from "@/domain/implementation-directives";

const COLS = "id,request_id,source_message_id,thread,title,body,status,commit_sha,last_error,attempts,created_at,updated_at,picked_up_at,implemented_at,verified_at,last_notified_at,last_notify_attempt_at,notify_attempts";

const rowSchema = z.object({
  id: z.coerce.number(),
  request_id: z.string(),
  source_message_id: z.coerce.number(),
  thread: z.string(),
  title: z.string().nullable(),
  body: z.string(),
  status: z.enum(DIRECTIVE_STATUSES),
  commit_sha: z.string().nullable(),
  last_error: z.string().nullable(),
  attempts: z.coerce.number(),
  created_at: z.string(),
  updated_at: z.string(),
  picked_up_at: z.string().nullable(),
  implemented_at: z.string().nullable(),
  verified_at: z.string().nullable(),
  last_notified_at: z.string().nullable().optional().default(null),
  last_notify_attempt_at: z.string().nullable().optional().default(null),
  notify_attempts: z.coerce.number().optional().default(0),
});

async function client() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  // The committed outbox migration is not yet in the generated database types.
  // Keep this schema scoped to the existing outbox; runtime validation stays below.
  type OutboxDatabase = {
    public: {
      Tables: {
        implementation_directives: {
          Row: ImplementationDirective & Record<string, unknown>;
          Insert: Pick<ImplementationDirective, "request_id" | "source_message_id" | "thread" | "title" | "body" | "status"> & Record<string, unknown>;
          Update: Partial<ImplementationDirective> & Record<string, unknown>;
          Relationships: [];
        };
      };
      Views: Record<string, never>;
      Functions: {
        transition_implementation_directive: {
          Args: { p_request_id: string; p_status: string; p_commit_sha: string | null; p_note: string | null };
          Returns: ImplementationDirective & Record<string, unknown>;
        };
        record_directive_notify: {
          Args: { p_request_id: string; p_at: string; p_sent: boolean };
          Returns: undefined;
        };
      };
    };
  };
  return supabaseAdmin as unknown as SupabaseClient<OutboxDatabase>;
}

function parseRow(value: unknown): ImplementationDirective {
  const parsed = rowSchema.safeParse(value);
  if (!parsed.success) throw new Error("Directive row unavailable.");
  return parsed.data;
}

function transitionError(message: string): Error {
  if (message.includes("implemented requires commit_sha")) return new Error("implemented requires commit_sha");
  if (message.includes("Directive not found")) return new Error("Directive not found");
  if (message.includes("Invalid directive transition") || message.includes("Invalid directive status")) {
    return new Error("Invalid directive transition");
  }
  return new Error("Directive transition unavailable.");
}

/** Service-role outbox. Reads and the idempotent insert use the table. Status changes use the SQL function only. */
export const directiveOutbox: DirectiveOutbox = {
  async insert(draft: DirectiveDraft): Promise<DirectiveInsertResult> {
    const db = await client();
    const { data, error } = await db.from("implementation_directives").insert({
      request_id: draft.request_id,
      source_message_id: draft.source_message_id,
      thread: draft.thread,
      title: draft.title || directiveTitleFromBody(draft.body),
      body: draft.body,
      status: "pending",
    }).select(COLS).single();
    if (error?.code === "23505") {
      const existing = await this.get(draft.request_id);
      if (!existing) throw new Error("Directive claim unavailable.");
      return { ...existing, inserted: false };
    }
    if (error) throw new Error("Directive storage unavailable.");
    return { ...parseRow(data), inserted: true };
  },
  async byRequestIds(ids: readonly string[]): Promise<ImplementationDirective[]> {
    if (!ids.length) return [];
    const db = await client();
    const { data, error } = await db.from("implementation_directives").select(COLS).in("request_id", [...ids]);
    if (error) throw new Error("Directive storage unavailable.");
    return (data ?? []).map(parseRow);
  },
  async escalationCandidates(now: Date): Promise<ImplementationDirective[]> {
    const db = await client();
    const { data, error } = await db.from("implementation_directives").select(COLS).order("id", { ascending: true });
    if (error) throw new Error("Directive storage unavailable.");
    return (data ?? []).map(parseRow).filter((row) => directiveNeedsEscalation(row, now.getTime()));
  },
  async listPending(limit: number): Promise<{ total: number; rows: ImplementationDirective[] }> {
    const db = await client();
    const cap = Math.min(DIRECTIVE_LIST_LIMIT, Math.max(1, Math.floor(limit)));
    const listed = await db.from("implementation_directives").select(COLS, { count: "exact" }).in("status", ["pending", "failed"]).order("created_at", { ascending: true }).order("id", { ascending: true }).limit(cap);
    if (listed.error) throw new Error("Directive storage unavailable.");
    const rows = (listed.data ?? []).map(parseRow).filter((row) => isPendingListStatus(row.status));
    return { total: listed.count ?? rows.length, rows };
  },
  async get(requestId: string): Promise<ImplementationDirective | null> {
    const db = await client();
    const { data, error } = await db.from("implementation_directives").select(COLS).eq("request_id", requestId).maybeSingle();
    if (error) throw new Error("Directive storage unavailable.");
    return data ? parseRow(data) : null;
  },
  async transition(input: DirectiveTransitionInput, now: Date): Promise<ImplementationDirective> {
    const current = await this.get(input.request_id);
    if (!current) throw new Error("Directive not found");
    // Reject here too, so a client never depends on the database text for the allowed table.
    applyDirectiveTransition(current, input, now.toISOString());
    const db = await client();
    const { data, error } = await db.rpc("transition_implementation_directive", {
      p_request_id: input.request_id,
      p_status: input.status,
      p_commit_sha: input.commit_sha ?? null,
      p_note: input.note ?? null,
    });
    if (error) throw transitionError(error.message);
    const row = Array.isArray(data) ? data[0] : data;
    return parseRow(row);
  },
  async pendingUnnotified(now: Date): Promise<ImplementationDirective[]> {
    const db = await client();
    const { data, error } = await db.from("implementation_directives").select(COLS).eq("status", "pending");
    if (error) throw new Error("Directive storage unavailable.");
    return (data ?? []).map(parseRow).filter((row) => directiveNotifyDue(row, now.getTime()));
  },
  async recordNotify(requestId: string, at: string, sent: boolean): Promise<void> {
    const db = await client();
    const { error } = await db.rpc("record_directive_notify", { p_request_id: requestId, p_at: at, p_sent: sent });
    if (error) throw new Error("Directive notify record unavailable.");
  },
};
