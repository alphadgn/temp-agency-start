import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { relayThread } from "@/domain/grok-relay";
import type { GrokRelayDeps } from "@/lib/grok-relay-service.server";
export default defineTool.withAppContext<GrokRelayDeps>()({
  name: "read_messages", title: "Read Grok relay messages",
  description: "Read positive reports and replies oldest first. Save the last id as after_id. Reading never wakes Grok.",
  inputSchema: { thread: relayThread, after_id: z.number().int().nonnegative().default(0), limit: z.number().int().min(1).max(100).default(50) },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ thread, after_id, limit }, ctx) => ({ content: [{ type: "text", text: JSON.stringify(await ctx.appContext.store.read(thread, after_id, limit)) }] }),
});
