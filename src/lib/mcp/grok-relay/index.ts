import { defineMcp } from "@lovable.dev/mcp-js";
import { MUSE_RELAY_INSTRUCTIONS } from "@/domain/grok-relay";
import send from "./tools/send-message";
import read from "./tools/read-messages";
import threads from "./tools/list-threads";
import context from "./tools/think-tank-context";

// Independent server; the existing holder OAuth MCP and Claude relay are untouched.
// Bearer authentication belongs to the enclosing route, before SDK handling or service imports execute.
export function defineGrokRelay() {
  return defineMcp({ name: "temp-agency", title: "Temp Agency", version: "1.0.0", instructions: MUSE_RELAY_INSTRUCTIONS,
    metrics: false, tools: [send, read, threads, context] });
}
export default defineGrokRelay();
