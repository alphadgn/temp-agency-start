import { defineTool } from "@lovable.dev/mcp-js";
import { z } from "zod";
import { defaultGrokRelayDeps } from "@/lib/grok-relay-service.server";
export default defineTool({
  name: "get_think_tank_context", title: "Read Think Tank research",
  description: "Read latest or named cycle, its exact source packets and timestamped stored market observations. No private holder records or fresh-quote claims.",
  inputSchema: { cycle_id: z.uuid().optional() },
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  handler: async ({ cycle_id }) => ({ content: [{ type: "text", text: JSON.stringify(await defaultGrokRelayDeps.store.context(cycle_id)) }] }),
});
