import { defineTool, ToolError, type ToolContext } from "@lovable.dev/mcp-js";
import { z } from "zod";
import {
  DIRECTIVE_LIST_LIMIT,
  DIRECTIVE_STATUSES,
  type DirectiveOutbox,
  type ImplementationDirective,
} from "@/domain/implementation-directives";
import { directiveOutbox } from "@/lib/implementation-directives.server";

const RO = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

export interface DirectiveCaller {
  getUserId(): string | null | undefined;
  getToken(): string | null | undefined;
}

export interface DirectiveToolDeps {
  store: DirectiveOutbox;
  now: () => Date;
  writerRole: (ctx: DirectiveCaller) => Promise<"admin" | "super_admin" | "support" | null>;
}

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function requireHolder(ctx: DirectiveCaller): string {
  const userId = ctx.getUserId();
  const token = ctx.getToken();
  if (!userId || !token) throw new ToolError("Sign-in required");
  return userId;
}

function listShape(row: ImplementationDirective) {
  return {
    request_id: row.request_id,
    title: row.title,
    body: row.body,
    status: row.status,
    created_at: row.created_at,
    attempts: row.attempts,
  };
}

async function defaultWriterRole(ctx: DirectiveCaller): Promise<"admin" | "super_admin" | "support" | null> {
  const userId = requireHolder(ctx);
  const { staffRoleOf } = await import("@/lib/admin.server");
  const { supabaseForUser } = await import("../supabase");
  return staffRoleOf(supabaseForUser(ctx as ToolContext), userId);
}

export const defaultDirectiveToolDeps: DirectiveToolDeps = {
  store: directiveOutbox,
  now: () => new Date(),
  writerRole: defaultWriterRole,
};

export async function listPendingDirectives(
  args: { limit?: number | undefined },
  ctx: DirectiveCaller,
  deps: DirectiveToolDeps = defaultDirectiveToolDeps,
) {
  requireHolder(ctx);
  const page = await deps.store.listPending(args.limit ?? DIRECTIVE_LIST_LIMIT);
  return text({ total: page.total, directives: page.rows.map(listShape) });
}

export async function getDirective(
  args: { request_id: string },
  ctx: DirectiveCaller,
  deps: DirectiveToolDeps = defaultDirectiveToolDeps,
) {
  requireHolder(ctx);
  const row = await deps.store.get(args.request_id);
  if (!row) throw new ToolError("Directive not found");
  return text(row);
}

export async function updateDirectiveStatus(
  args: { request_id: string; status: (typeof DIRECTIVE_STATUSES)[number]; commit_sha?: string | undefined; note?: string | undefined },
  ctx: DirectiveCaller,
  deps: DirectiveToolDeps = defaultDirectiveToolDeps,
) {
  requireHolder(ctx);
  const role = await deps.writerRole(ctx);
  if (role !== "admin" && role !== "super_admin") throw new ToolError("Not found");
  try {
    const row = await deps.store.transition({
      request_id: args.request_id,
      status: args.status,
      ...(args.commit_sha ? { commit_sha: args.commit_sha } : {}),
      ...(args.note ? { note: args.note } : {}),
    }, deps.now());
    return text(row);
  } catch (error) {
    throw new ToolError(error instanceof Error ? error.message : "Invalid directive transition");
  }
}

export const listPendingDirectivesTool = defineTool({
  name: "list_pending_directives",
  title: "List pending directives",
  description: "List implementation directives in pending or failed status, oldest first. Signed-in holders only. Read-only.",
  inputSchema: {
    limit: z.number().int().min(1).max(DIRECTIVE_LIST_LIMIT).optional().describe("Page size, default 20, maximum 20."),
  },
  annotations: RO,
  handler: (args, ctx) => listPendingDirectives(args, ctx),
});

export const getDirectiveTool = defineTool({
  name: "get_directive",
  title: "Get directive",
  description: "Read one implementation directive by request_id. Signed-in holders only. Read-only.",
  inputSchema: {
    request_id: z.string().trim().min(1).max(200),
  },
  annotations: RO,
  handler: (args, ctx) => getDirective(args, ctx),
});

export const updateDirectiveStatusTool = defineTool({
  name: "update_directive_status",
  title: "Update directive status",
  description: "Move one implementation directive along pending, picked_up, implemented, verified, or failed. Admin and super_admin holders only. Writes implementation_directives and nothing else.",
  inputSchema: {
    request_id: z.string().trim().min(1).max(200),
    status: z.enum(DIRECTIVE_STATUSES),
    commit_sha: z.string().trim().min(1).max(80).optional().describe("Required when status is implemented."),
    note: z.string().trim().min(1).max(2000).optional().describe("Stored as last_error when status is failed."),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  handler: (args, ctx) => updateDirectiveStatus(args, ctx),
});
