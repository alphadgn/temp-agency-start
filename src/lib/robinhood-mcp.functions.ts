import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const startRobinhoodMcpConnect = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { startConnect } = await import("@/lib/robinhood-mcp-auth.server");
  try { return await startConnect(context.userId); }
  catch { throw new Error("Robinhood Agentic authorization could not start. Check Agentic Trading beta access and try again."); }
});
export const robinhoodMcpStatus = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { mcpStatus } = await import("@/lib/robinhood-mcp.server");
  return mcpStatus(context.userId);
});
export const verifyRobinhoodMcp = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { verifyMcp } = await import("@/lib/robinhood-mcp.server");
  try { return await verifyMcp(context.userId); }
  catch (error) { return { ok: false, detail: error instanceof Error ? error.message : "Robinhood Agentic could not be verified." }; }
});
export const disconnectRobinhoodMcp = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { disconnectMcp } = await import("@/lib/robinhood-mcp-auth.server");
  return disconnectMcp(context.userId);
});