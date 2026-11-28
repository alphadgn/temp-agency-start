import { defineTool } from "@lovable.dev/mcp-js";
import { sendGrokMessageSchema } from "@/domain/grok-relay";
import { sendApprovedGrokMessage, type GrokRelayDeps } from "@/lib/grok-relay-service.server";

export default defineTool.withAppContext<GrokRelayDeps>()({
  name: "send_message", title: "Send approved guidance to Grok",
  description: "Wake Grok for research only after TheRon's explicit green light. Record the exact approval and reuse request_id after timeouts.",
  inputSchema: sendGrokMessageSchema.shape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  handler: async (input, ctx) => {
    const result = await sendApprovedGrokMessage(input, ctx.appContext, ctx.signal);
    return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.status === "failed" };
  },
});
