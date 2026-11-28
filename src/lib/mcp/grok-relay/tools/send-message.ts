import { defineTool } from "@lovable.dev/mcp-js";
import { sendMessageToolShape } from "@/domain/grok-relay";
import { postChiefOfStaffReply, sendApprovedGrokMessage, defaultGrokRelayDeps } from "@/lib/grok-relay-service.server";

export default defineTool({
  name: "send_message", title: "Send approved guidance or Chief of Staff reply",
  description: "For Muse: send approved guidance (approved=true, approval_note, request_id; delivery immediate or scheduled). For Chief of Staff: post a research reply referencing reply_to without calling xAI.",
  inputSchema: sendMessageToolShape,
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  handler: async (input, ctx) => {
    if (input.sender === "chief_of_staff") {
      const result = await postChiefOfStaffReply(
        {
          sender: "chief_of_staff",
          body: input.body,
          thread: input.thread,
          reply_to: input.reply_to as number,
          ...(input.kind ? { kind: input.kind } : {}),
        },
        defaultGrokRelayDeps,
      );
      return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.status === "failed" };
    }
    const result = await sendApprovedGrokMessage(
      {
        body: input.body,
        thread: input.thread,
        request_id: input.request_id as string,
        approved: input.approved as true,
        approval_note: input.approval_note as string,
        delivery: input.delivery,
      },
      defaultGrokRelayDeps,
      ctx.signal,
    );
    return { content: [{ type: "text", text: JSON.stringify(result) }], isError: result.status === "failed" };
  },
});
