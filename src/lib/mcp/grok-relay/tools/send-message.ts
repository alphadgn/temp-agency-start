import { defineTool } from "@lovable.dev/mcp-js";
import { sendMessageToolShape } from "@/domain/grok-relay";
import { routeGrokSend, defaultGrokRelayDeps } from "@/lib/grok-relay-service.server";

export default defineTool({
  name: "send_message", title: "Send approved guidance or Chief of Staff reply",
  description: "For Muse: queue approved guidance (approved=true, approval_note, request_id). Pass kind implementation_directive for code or build work; an unmarked message stays research guidance. Both delivery values return queued before xAI runs. For Chief of Staff: post a research reply referencing reply_to without calling xAI, or kind escalation for a stall notice.",
  inputSchema: sendMessageToolShape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  handler: async (input) => {
    const result = await routeGrokSend(input, defaultGrokRelayDeps);
    return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.status === "failed" };
  },
});
