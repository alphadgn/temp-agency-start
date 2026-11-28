import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import type { GrokRelayDeps } from "@/lib/grok-relay-service.server";
export default defineTool.withAppContext<GrokRelayDeps>()({
  name: "get_think_tank_context", title: "Read Think Tank research",
  description: "Read latest or named cycle, its exact source packets and timestamped stored market observations. No private holder records or fresh-quote claims.",
  inputSchema: { cycle_id: z.uuid().optional() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ cycle_id }, ctx) => ({ content: [{ type: "text", text: JSON.stringify(await ctx.appContext.store.context(cycle_id)) }] }),
});
