import { defineTool } from "@lovable.dev/mcp-js";
import type { GrokRelayDeps } from "@/lib/grok-relay-service.server";
export default defineTool.withAppContext<GrokRelayDeps>()({
  name: "list_threads", title: "List Grok relay threads", description: "List thread heads without waking Grok.", inputSchema: {},
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async (_input, ctx) => ({ content: [{ type: "text", text: JSON.stringify(await ctx.appContext.store.threads()) }] }),
});
