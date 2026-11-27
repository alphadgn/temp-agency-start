import { randomUUID } from "node:crypto";
import { LIVE_ROUTE_ACTIVE } from "@/domain/live-route";

function equityBlockerCode(message: string): string {
  const detail = message.toLowerCase();
  if (detail.includes("paper")) return "ENVIRONMENT_BLOCKED";
  if (detail.includes("kill switch")) return "KILL_SWITCH";
  if (detail.includes("not connected") || detail.includes("unmatched")) return "PROVIDER_UNAVAILABLE";
  if (detail.includes("paused") || detail.includes("stopped")) return "TRADING_HALTED";
  return "APPLICATION_RISK_LIMIT";
}
import {
  CANCEL_ARG_ALIASES,
  ORDER_ARG_ALIASES,
  QUOTE_ARG_ALIASES,
  buildToolArgsFromSchema,
  equityOrderInputSchema,
  equitySafetyBlockers,
  equitySymbolSchema,
  extractMcpPayload,
  extractOrderSummary,
  extractQuoteSummary,
  requireCapability,
  reviewedEquityOrder,
  type AdvertisedTool,
  type CapabilityMap,
  type EquityOrderInput,
  type EquitySafetyFacts,
  type McpCapability,
} from "@/domain/robinhood-mcp";
import { loadConnection } from "@/lib/robinhood-mcp-auth.server";
import { CapabilityError, fingerprintsOf, listAllTools, parseStoredCapabilityMap, validateToolArgs, withMcpClient } from "@/lib/robinhood-mcp.server";

const REQUIRED_ORDER_CAPABILITIES: readonly McpCapability[] = ["order_review", "order_place"];

export type EquityOrderStatus = "blocked" | "pending_approval" | "submitted" | "cancelled" | "failed";

export interface EquityOrderResult {
  id: string;
  status: EquityOrderStatus;
  symbol: string;
  quantity: number;
  limitPrice: number;
  timeInForce: "gfd" | "gtc";
  venueOrderId: string | null;
  approvalUrl: string | null;
  reviewTool: string | null;
  placeTool: string | null;
  detail: string;
  rejectionCode: string | null;
}

export interface EquityOrderDeps {
  readSafetyFacts(userId: string): Promise<{ facts: EquitySafetyFacts; mapping: CapabilityMap }>;
  withOrderSession<T>(userId: string, work: (session: { listTools: () => Promise<AdvertisedTool[]>; callTool: (name: string, args: Record<string, unknown>) => Promise<{ structuredContent?: unknown; content?: unknown; isError?: boolean }> }) => Promise<T>): Promise<T>;
  runUnifiedGate(userId: string, order: EquityOrderInput): Promise<{ passed: boolean; code: string | null; reason: string | null }>;
  recordOrder(row: {
    id: string;
    userId: string;
    order: EquityOrderInput;
    status: EquityOrderStatus;
    venueOrderId: string | null;
    reviewTool: string | null;
    placeTool: string | null;
    detail: string;
  }): Promise<void>;
}

async function readDefaultSafetyFacts(userId: string): Promise<{ facts: EquitySafetyFacts; mapping: CapabilityMap }> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { killSwitchActive } = await import("@/lib/admin.server");
  const { readTradingControl } = await import("@/lib/trading-state.server");
  const { holderEntryProblem } = await import("@/lib/holder-policy.server");
  const [globalKillSwitch, control, holderProblem, profileRes, conn] = await Promise.all([
    killSwitchActive(),
    readTradingControl(userId),
    holderEntryProblem(userId, "live"),
    supabaseAdmin.from("profiles").select("live_enabled,trading_country").eq("id", userId).maybeSingle(),
    loadConnection(userId),
  ]);
  const mapping = conn ? parseStoredCapabilityMap(conn.capabilities) : {};
  const missingOrderCapabilities = REQUIRED_ORDER_CAPABILITIES.filter((c) => !mapping[c]);
  return {
    mapping,
    facts: {
      liveRouteActive: LIVE_ROUTE_ACTIVE,
      globalKillSwitch,
      liveEnabled: profileRes.data?.live_enabled === true,
      holderProblem,
      country: profileRes.data?.trading_country ?? null,
      tradingState: control.state,
      mcpConnected: !!conn,
      missingOrderCapabilities,
    },
  };
}

const defaultDeps: EquityOrderDeps = {
  readSafetyFacts: readDefaultSafetyFacts,
  withOrderSession: (userId, work) =>
    withMcpClient(
      userId,
      (client) =>
        work({
          listTools: () => listAllTools(client),
          callTool: (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout: 20000 }) as Promise<{ structuredContent?: unknown; content?: unknown; isError?: boolean }>,
        }),
      // Order review/place/cancel are never auto-retried on transport ambiguity.
      false,
    ),
  async runUnifiedGate(userId, order) {
    const { runSafetyGateForOrder } = await import("@/lib/safety-gate.server");
    const stakeUsd = Math.round(order.quantity * order.limitPrice * 100) / 100;
    const { verdict } = await runSafetyGateForOrder({
      userId,
      tempId: null,
      environment: "live",
      provider: "robinhood",
      symbol: order.symbol,
      side: order.side,
      qty: order.quantity,
      priceUsd: order.limitPrice,
      stakeUsd: stakeUsd > 0 ? stakeUsd : 0.01,
      dryRun: false,
      preflightOk: true,
      preflightDetail: "Robinhood Agentic equity order reached order_review only after the 15-Step Safety Gate.",
      authoritySatisfied: true,
      authorityDetail: "Equity execution re-checks the safety gate before review and again before place.",
    });
    return { passed: verdict.passed, code: verdict.rejectionCode, reason: verdict.rejectionReason };
  },
  async recordOrder({ id, userId, order, status, venueOrderId, reviewTool, placeTool, detail }) {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("robinhood_mcp_equity_orders").insert({
      id,
      user_id: userId,
      symbol: order.symbol,
      side: order.side,
      order_type: order.orderType,
      time_in_force: order.timeInForce,
      quantity: order.quantity,
      limit_price: order.limitPrice,
      status,
      venue_order_id: venueOrderId,
      review_tool: reviewTool,
      place_tool: placeTool,
      detail: detail.slice(0, 500),
    });
    if (error) throw new Error("Could not record Robinhood Agentic equity order outcome.");
  },
};

export async function readEquityOrderReadiness(userId: string) {
  const { facts, mapping } = await readDefaultSafetyFacts(userId);
  const { blockers } = equitySafetyBlockers(facts);
  return {
    connected: facts.mcpConnected,
    liveEnabled: facts.liveEnabled,
    tradingState: facts.tradingState,
    country: facts.country,
    globalKillSwitch: facts.globalKillSwitch,
    hasOrderReview: Boolean(mapping.order_review),
    hasOrderPlace: Boolean(mapping.order_place),
    hasEquityQuote: Boolean(mapping.equity_quote),
    hasOrderCancel: Boolean(mapping.order_cancel),
    missingOrderCapabilities: [...facts.missingOrderCapabilities],
    blockers,
  };
}

export async function quoteRobinhoodMcpEquity(userId: string, rawSymbol: string) {
  const symbol = equitySymbolSchema.parse(rawSymbol);
  const row = await loadConnection(userId);
  if (!row) throw new Error("Robinhood Agentic is not connected.");
  const mapping = parseStoredCapabilityMap(row.capabilities);
  return withMcpClient(userId, async (client) => {
    const tools = await listAllTools(client);
    let tool: AdvertisedTool;
    try { tool = requireCapability(mapping, tools, fingerprintsOf(tools), "equity_quote"); }
    catch (e) { throw new CapabilityError(e instanceof Error ? e.message : "Robinhood Agentic unmatched capability: equity_quote."); }
    const args = buildToolArgsFromSchema(tool, { symbol }, QUOTE_ARG_ALIASES, "equity_quote");
    validateToolArgs(tool, args, "equity_quote");
    const result = await client.callTool({ name: tool.name, arguments: args }, undefined, { timeout: 15000 });
    if (result.isError) throw new CapabilityError(`Robinhood Agentic could not read a quote for ${symbol}.`);
    return extractQuoteSummary(symbol, extractMcpPayload(result));
  });
}

/** Guarded equity execution: full safety gates -> advertised order_review -> fresh safety gates -> advertised order_place. */
export async function executeRobinhoodMcpEquityOrder(userId: string, rawInput: unknown, deps: EquityOrderDeps = defaultDeps): Promise<EquityOrderResult> {
  const order = equityOrderInputSchema.parse(rawInput);
  const id = randomUUID();
  const checkSafety = async () => {
    const { facts, mapping } = await deps.readSafetyFacts(userId);
    const { blockers } = equitySafetyBlockers(facts);
    if (blockers.length > 0) {
      const blocked = new CapabilityError(blockers.join(" "));
      (blocked as CapabilityError & { code?: string }).code = equityBlockerCode(blockers.join(" "));
      throw blocked;
    }
    const gate = await deps.runUnifiedGate(userId, order);
    if (!gate.passed) {
      const blocked = new CapabilityError(gate.reason ?? "Blocked by the 15-Step Safety Gate.");
      (blocked as CapabilityError & { code?: string }).code = gate.code ?? "APPLICATION_RISK_LIMIT";
      throw blocked;
    }
    return mapping;
  };
  const codeOf = (error: unknown) =>
    error && typeof error === "object" && "code" in error && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : null;

  let mapping: CapabilityMap;
  try {
    mapping = await checkSafety();
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Equity order blocked by safety gates.";
    await deps.recordOrder({ id, userId, order, status: "blocked", venueOrderId: null, reviewTool: null, placeTool: null, detail });
    return { id, status: "blocked", symbol: order.symbol, quantity: order.quantity, limitPrice: order.limitPrice, timeInForce: order.timeInForce, venueOrderId: null, approvalUrl: null, reviewTool: null, placeTool: null, detail, rejectionCode: codeOf(error) };
  }

  let reviewToolName: string | null = null;
  let placeToolName: string | null = null;
  try {
    const outcome = await deps.withOrderSession(userId, async (session) => {
      const tools = await session.listTools();
      const fps = fingerprintsOf(tools);
      let reviewTool: AdvertisedTool;
      let placeTool: AdvertisedTool;
      try {
        reviewTool = requireCapability(mapping, tools, fps, "order_review");
        placeTool = requireCapability(mapping, tools, fps, "order_place");
      } catch (e) {
        throw new CapabilityError(e instanceof Error ? e.message : "Robinhood Agentic order capabilities are unmatched.");
      }
      reviewToolName = reviewTool.name;
      const baseValues = { symbol: order.symbol, side: order.side, orderType: order.orderType, quantity: order.quantity, limitPrice: order.limitPrice, timeInForce: order.timeInForce, clientOrderId: id };
      const reviewArgs = buildToolArgsFromSchema(reviewTool, baseValues, ORDER_ARG_ALIASES, "order_review");
      validateToolArgs(reviewTool, reviewArgs, "order_review");

      return reviewedEquityOrder({
        safetyGate: async () => { await checkSafety(); },
        review: async () => {
          const res = await session.callTool(reviewTool.name, reviewArgs);
          if (res.isError) return { status: "rejected", message: "Robinhood refused the order review." };
          return extractMcpPayload(res);
        },
        place: async (reviewPayload) => {
          const reviewSummary = extractOrderSummary(reviewPayload);
          placeToolName = placeTool.name;
          const placeArgs = buildToolArgsFromSchema(placeTool, { ...baseValues, reviewId: reviewSummary.reviewId ?? undefined }, ORDER_ARG_ALIASES, "order_place");
          validateToolArgs(placeTool, placeArgs, "order_place");
          const res = await session.callTool(placeTool.name, placeArgs);
          if (res.isError) return { status: "failed", message: "Robinhood refused order placement." };
          return extractMcpPayload(res);
        },
      });
    });

    const summary = extractOrderSummary(outcome.result);
    const status: EquityOrderStatus = outcome.status === "pending_approval" ? "pending_approval" : outcome.status === "submitted" ? "submitted" : "blocked";
    const detail =
      status === "pending_approval"
        ? `Pending human approval in Robinhood (${summary.message ?? "not a failure and not a fill"}).`
        : status === "submitted"
          ? `Submitted ${order.side.toUpperCase()} ${order.quantity} ${order.symbol} limit $${order.limitPrice.toFixed(2)} via Robinhood Agentic${summary.orderId ? ` (order ${summary.orderId})` : ""}.`
          : summary.message ?? "Robinhood order review did not approve placement. No order was placed.";
    await deps.recordOrder({ id, userId, order, status, venueOrderId: summary.orderId, reviewTool: reviewToolName, placeTool: placeToolName, detail });
    return { id, status, symbol: order.symbol, quantity: order.quantity, limitPrice: order.limitPrice, timeInForce: order.timeInForce, venueOrderId: summary.orderId, approvalUrl: summary.approvalUrl, reviewTool: reviewToolName, placeTool: placeToolName, detail, rejectionCode: status === "blocked" ? "APPLICATION_RISK_LIMIT" : null };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "Robinhood Agentic order could not be completed.";
    const status: EquityOrderStatus = error instanceof CapabilityError ? "blocked" : "failed";
    await deps.recordOrder({ id, userId, order, status, venueOrderId: null, reviewTool: reviewToolName, placeTool: placeToolName, detail });
    return { id, status, symbol: order.symbol, quantity: order.quantity, limitPrice: order.limitPrice, timeInForce: order.timeInForce, venueOrderId: null, approvalUrl: null, reviewTool: reviewToolName, placeTool: placeToolName, detail, rejectionCode: codeOf(error) };
  }
}

export async function cancelRobinhoodMcpEquityOrder(userId: string, orderRecordId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: row, error } = await supabaseAdmin.from("robinhood_mcp_equity_orders").select("id,symbol,status,venue_order_id").eq("id", orderRecordId).eq("user_id", userId).maybeSingle();
  if (error || !row) throw new Error("Equity order record not found.");
  if (row.status !== "submitted" && row.status !== "pending_approval") throw new Error(`Order is already ${row.status.replace("_", " ")}.`);
  if (!row.venue_order_id) throw new Error("Robinhood did not return a venue order ID for this entry; cancel it directly in Robinhood.");
  const conn = await loadConnection(userId);
  if (!conn) throw new Error("Robinhood Agentic is not connected.");
  const mapping = parseStoredCapabilityMap(conn.capabilities);
  await withMcpClient(
    userId,
    async (client) => {
      const tools = await listAllTools(client);
      let cancelTool: AdvertisedTool;
      try { cancelTool = requireCapability(mapping, tools, fingerprintsOf(tools), "order_cancel"); }
      catch (e) { throw new CapabilityError(e instanceof Error ? e.message : "Robinhood Agentic unmatched capability: order_cancel."); }
      const args = buildToolArgsFromSchema(cancelTool, { orderId: row.venue_order_id, symbol: row.symbol }, CANCEL_ARG_ALIASES, "order_cancel");
      validateToolArgs(cancelTool, args, "order_cancel");
      const res = await client.callTool({ name: cancelTool.name, arguments: args }, undefined, { timeout: 20000 });
      if (res.isError) throw new CapabilityError("Robinhood refused the cancel request.");
    },
    false,
  );
  const detail = `Order ${row.venue_order_id} cancelled via Robinhood Agentic.`;
  await supabaseAdmin.from("robinhood_mcp_equity_orders").update({ status: "cancelled", detail, updated_at: new Date().toISOString() }).eq("id", row.id).eq("user_id", userId);
  return { ok: true, id: row.id, detail };
}

export async function listRobinhoodMcpEquityOrders(userId: string) {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("robinhood_mcp_equity_orders")
    .select("id,symbol,side,order_type,time_in_force,quantity,limit_price,status,venue_order_id,review_tool,place_tool,detail,created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(15);
  if (error) throw new Error("Could not load Robinhood Agentic equity orders.");
  return data ?? [];
}