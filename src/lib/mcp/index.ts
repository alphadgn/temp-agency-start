import { auth, defineMcp } from "@lovable.dev/mcp-js";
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
    "Read-only tools for a TEMP Agency holder: trading state, trade proposals, strategies and the employment record. These tools never place, approve or cancel orders.",
  auth: auth.oauth.issuer({
    issuer: `https://${projectRef}.supabase.co/auth/v1`,
    acceptedAudiences: "authenticated",
  }),
  tools: [tradingStateTool, listProposalsTool, listStrategiesTool, employmentRecordTool],
});
