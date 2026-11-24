import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { equityOrderInputSchema, equitySymbolSchema } from "@/domain/robinhood-mcp";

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
export const robinhoodMcpEquityReadiness = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { readEquityOrderReadiness } = await import("@/lib/robinhood-mcp-equity.server");
  return readEquityOrderReadiness(context.userId);
});
export const robinhoodMcpEquityOrders = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth]).handler(async ({ context }) => {
  const { listRobinhoodMcpEquityOrders } = await import("@/lib/robinhood-mcp-equity.server");
  return listRobinhoodMcpEquityOrders(context.userId);
});
export const robinhoodMcpEquityQuote = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ symbol: equitySymbolSchema }).parse(d))
  .handler(async ({ context, data }) => {
    const { quoteRobinhoodMcpEquity } = await import("@/lib/robinhood-mcp-equity.server");
    return quoteRobinhoodMcpEquity(context.userId, data.symbol);
  });
export const submitRobinhoodMcpEquityOrder = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => equityOrderInputSchema.parse(d))
  .handler(async ({ context, data }) => {
    const { executeRobinhoodMcpEquityOrder } = await import("@/lib/robinhood-mcp-equity.server");
    return executeRobinhoodMcpEquityOrder(context.userId, data);
  });
export const cancelRobinhoodMcpEquityOrderFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ context, data }) => {
    const { cancelRobinhoodMcpEquityOrder } = await import("@/lib/robinhood-mcp-equity.server");
    return cancelRobinhoodMcpEquityOrder(context.userId, data.id);
  });