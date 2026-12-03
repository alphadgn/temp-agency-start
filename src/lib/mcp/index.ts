import { auth, defineMcp } from "@lovable.dev/mcp-js";
import {
  getDirectiveTool,
  listPendingDirectivesTool,
  updateDirectiveStatusTool,
} from "./tools/directives";
import {
  employmentRecordTool,
  listProposalsTool,
  listStrategiesTool,
  tradingStateTool,
} from "./tools/read";

const projectRef = import.meta.env["VITE_SUPABASE_PROJECT_ID"] ?? "project-ref-unset";

export default defineMcp({
  name: "temp-agency",
  title: "Temp Agency",
  version: "0.1.0",
  instructions:
    "Read-only tools for a TEMP Agency holder: trading state, trade proposals, strategies and the employment record. These tools never place, approve or cancel orders. list_pending_directives and get_directive read the implementation outbox for a signed-in holder. update_directive_status is the only write; it updates implementation_directives only, and only for an admin or super_admin holder. The Chief of Staff relay tools do not include update_directive_status. Grokbot calls it when the Chief directs a close.",
  auth: auth.oauth.issuer({
    issuer: `https://${projectRef}.supabase.co/auth/v1`,
    acceptedAudiences: "authenticated",
  }),
  tools: [
    tradingStateTool,
    listProposalsTool,
    listStrategiesTool,
    employmentRecordTool,
    listPendingDirectivesTool,
    getDirectiveTool,
    updateDirectiveStatusTool,
  ],
});
