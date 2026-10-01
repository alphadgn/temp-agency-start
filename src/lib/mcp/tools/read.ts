import { defineTool, ToolError } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { supabaseForUser } from "../supabase";

const RO = { readOnlyHint: true, idempotentHint: true, openWorldHint: false } as const;

function text(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

export const tradingStateTool = defineTool({
  name: "get_trading_state",
  title: "Get trading state",
  description: "Read the holder's trading state (running, paused, stopped) and whether Automatic is on.",
  annotations: RO,
  handler: async (_args, ctx) => {
    const { data, error } = await supabaseForUser(ctx)
      .from("profiles")
      .select("trading_state, trading_state_changed_at, automatic, automatic_notices")
      .eq("id", ctx.getUserId()!)
      .maybeSingle();
    if (error) throw new ToolError(error.message);
    if (!data) throw new ToolError("No profile found for this account.");
    return text(data);
  },
});

export const listProposalsTool = defineTool({
  name: "list_proposals",
  title: "List proposals",
  description: "List the holder's recent trade proposals with venue, price, size, state and how they were decided.",
  inputSchema: {
    state: z.string().optional().describe("Filter by state, e.g. pending, placed, rejected."),
    limit: z.number().int().min(1).max(100).optional().describe("Max rows, default 25."),
  },
  annotations: RO,
  handler: async ({ state, limit }, ctx) => {
    let q = supabaseForUser(ctx)
      .from("proposals")
      .select(
        "id, created_at, temp_id, venue, question, pair, outcome, limit_cents, size, max_loss_cents, state, decided_via, decided_at, edge_points, error",
      )
      .order("created_at", { ascending: false })
      .limit(limit ?? 25);
    if (state) q = q.eq("state", state);
    const { data, error } = await q;
    if (error) throw new ToolError(error.message);
    return text(data ?? []);
  },
});

export const listStrategiesTool = defineTool({
  name: "list_strategies",
  title: "List strategies",
  description: "List the holder's saved strategies, which are armed, and their rule parameters.",
  annotations: RO,
  handler: async (_args, ctx) => {
    const { data, error } = await supabaseForUser(ctx)
      .from("strategies")
      .select("id, name, armed, source, created_at, params")
      .order("created_at", { ascending: false });
    if (error) throw new ToolError(error.message);
    return text(data ?? []);
  },
});

export const employmentRecordTool = defineTool({
  name: "get_employment_record",
  title: "Get employment record",
  description: "Read recent entries from the append-only employment record, optionally for one TEMP.",
  inputSchema: {
    temp_id: z.number().int().min(1).max(2222).optional().describe("TEMP token id."),
    limit: z.number().int().min(1).max(200).optional().describe("Max rows, default 50."),
  },
  annotations: RO,
  handler: async ({ temp_id, limit }, ctx) => {
    let q = supabaseForUser(ctx)
      .from("employment_events")
      .select("id, at, temp_id, type, payload")
      .order("at", { ascending: false })
      .limit(limit ?? 50);
    if (temp_id) q = q.eq("temp_id", temp_id);
    const { data, error } = await q;
    if (error) throw new ToolError(error.message);
    return text(data ?? []);
  },
});
