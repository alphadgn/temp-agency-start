/**
 * Streamable HTTP MCP for Muse independent QC. Bearer token only.
 * Tools read or propose. They do not place, approve, or cancel orders.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import {
  MUSE_TOOLS,
  isMuseReadTool,
  museToolDenied,
  scrubMusePayload,
  scrubMuseText,
  validateLiveIndicatorScorecard,
  type MuseToolName,
  type RecommendationKind,
} from "@/domain/muse-qc";

const PROTOCOL = "2025-03-26";

export interface MuseMcpDeps {
  readonly token?: string | undefined;
  audit?(tool: string, summary: string): Promise<void>;
  callTool?(name: string, args: Record<string, unknown>): Promise<unknown>;
}

function secretEquals(given: string, expected: string): boolean {
  const left = createHash("sha256").update(given).digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}

function authorized(request: Request, token: string | undefined): boolean {
  if (!token) return false;
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/.exec(header);
  const given = match?.[1];
  if (!given) return false;
  return secretEquals(given, token);
}

function plain(status: number, message: string, extra?: HeadersInit): Response {
  return new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...extra } });
}

function rpc(id: unknown, result: unknown, status = 200): Response {
  return Response.json({ jsonrpc: "2.0", id, result }, { status, headers: { "cache-control": "no-store" } });
}

function rpcError(id: unknown, code: number, message: string, status = 200): Response {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message } }, { status, headers: { "cache-control": "no-store" } });
}

function toolText(value: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(scrubMusePayload(value)) }], isError };
}

function argsOf(params: unknown): Record<string, unknown> {
  if (!params || typeof params !== "object") return {};
  const raw = (params as { arguments?: unknown }).arguments;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function str(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

function requireText(value: string, label: string, max: number): string {
  if (!value || value.length > max) throw new Error(`${label} is required.`);
  return value;
}

async function defaultAudit(tool: string, summary: string): Promise<void> {
  const { audit } = await import("@/lib/admin.server");
  const safeTool = tool.replace(/[^a-z0-9_:-]/gi, "").slice(0, 60);
  await audit("muse", `mcp:${safeTool}`, null, scrubMuseText(summary));
}

async function defaultCall(name: MuseToolName, args: Record<string, unknown>): Promise<unknown> {
  const store = await import("@/lib/think-tank-store.server");
  const limit = typeof args["limit"] === "number" ? Math.min(100, Math.max(1, Math.floor(args["limit"]))) : undefined;
  if (name === "list_think_tank_cycles") return (await store.listCycles(limit ?? 24)).map(store.publicCycle);
  if (name === "get_think_tank_cycle") {
    const id = str(args, "id") || str(args, "slot_key");
    requireText(id, "id", 80);
    const cycle = await store.getCycle(id);
    if (!cycle) throw new Error("Cycle not found.");
    return store.publicCycle(cycle);
  }
  if (name === "list_strategy_check_reports") {
    const { listStrategyReports } = await import("@/lib/strategy-reports.server");
    return scrubMusePayload(await listStrategyReports());
  }
  if (name === "get_strategy_check_report") {
    const { getStrategyReport } = await import("@/lib/strategy-reports.server");
    const report = await getStrategyReport(requireText(str(args, "id"), "id", 80));
    if (!report) throw new Error("Report not found.");
    return scrubMusePayload(report);
  }
  if (name === "list_market_conditions") return scrubMusePayload(await store.listMarketConditions(limit ?? 40));
  if (name === "list_think_tank_packets") return scrubMusePayload(await store.listPackets(limit ?? 50));
  if (name === "list_chief_of_staff_flags") return scrubMusePayload(await store.listFlags(limit ?? 50));
  if (name === "list_knowledge_topics") return scrubMusePayload(await store.listKnowledge(limit ?? 100));
  if (name === "list_recommendations") return (await store.listRecommendations(str(args, "status") || null, limit ?? 100)).map(store.publicRecommendation);
  if (name === "list_live_indicator_scorecards") return (await store.listScorecards(limit ?? 50)).map(store.publicRecommendation);
  if (name === "submit_muse_qc_verdict") {
    const saved = await store.submitQcVerdict({
      cycleId: requireText(str(args, "cycle_id"), "cycle_id", 80),
      findingKey: requireText(str(args, "finding_key"), "finding_key", 160),
      verdict: str(args, "verdict") === "send_back" ? "send_back" : str(args, "verdict") === "pass" ? "pass" : str(args, "verdict") === "no_improvement" ? "no_improvement" : (() => { throw new Error("verdict must be pass, send_back, or no_improvement."); })(),
      title: requireText(str(args, "title"), "title", 200),
      rationale: requireText(str(args, "rationale"), "rationale", 4000),
      payload: args["payload"] ?? {},
      nowIso: new Date().toISOString(),
    });
    return store.publicRecommendation(saved);
  }
  if (name === "record_live_indicator_scorecard") {
    const checked = validateLiveIndicatorScorecard({
      win_rate: args["win_rate"],
      realized_pnl: args["realized_pnl"],
      drawdown: args["drawdown"],
      stop_loss_hit_rate: args["stop_loss_hit_rate"],
      take_profit_hit_rate: args["take_profit_hit_rate"],
      execution_vs_signal_slippage: args["execution_vs_signal_slippage"],
      baseline_delta: args["baseline_delta"],
      trades_opened: args["trades_opened"],
      evaluated_at: args["evaluated_at"],
    });
    if (!checked.ok) throw new Error(checked.reason);
    await store.recordScorecard({
      cycleId: requireText(str(args, "cycle_id"), "cycle_id", 80),
      recommendationId: str(args, "recommendation_id") || null,
      scorecard: checked.scorecard,
    });
    return checked.scorecard;
  }
  if (name === "submit_recommendation" || name === "propose_parameter_change" || name === "propose_knowledge_update" || name === "comment_on_flag") {
    const kind: RecommendationKind =
      name === "propose_parameter_change" ? "parameter_change" : name === "propose_knowledge_update" ? "knowledge_update" : name === "comment_on_flag" ? "flag_comment" : "recommendation";
    const saved = await store.addProposal({
      cycleId: str(args, "cycle_id") || null,
      findingKey: requireText(str(args, "finding_key"), "finding_key", 160),
      kind,
      title: requireText(str(args, "title"), "title", 200),
      rationale: requireText(str(args, "rationale"), "rationale", 4000),
      payload: args["payload"] ?? {},
      relatedFlagId: str(args, "flag_id") || null,
      relatedReportId: str(args, "report_id") || null,
    });
    return store.publicRecommendation(saved);
  }
  if (name === "open_flag") {
    const opened = await store.openFlag({
      asset: requireText(str(args, "asset"), "asset", 40),
      severity: str(args, "severity") || "low",
      notes: requireText(str(args, "notes"), "notes", 4000),
      strategy: str(args, "strategy") || `Muse ${str(args, "asset")}`,
    });
    return { id: opened.id, status: "open" };
  }
  throw new Error("Tool not available.");
}

function toolCatalog() {
  return {
    tools: MUSE_TOOLS.map((name) => ({
      name,
      description: isMuseReadTool(name)
        ? `Read ${name.replaceAll("_", " ")}. No orders.`
        : `Propose ${name.replaceAll("_", " ")}. Nothing is applied automatically.`,
      inputSchema: { type: "object", additionalProperties: true },
    })),
  };
}

export async function handleThinkTankMcp(request: Request, deps: MuseMcpDeps = {}): Promise<Response> {
  const token = "token" in deps ? deps.token : process.env["MUSE_THINK_TANK_TOKEN"];
  if (!authorized(request, token)) return plain(401, "Unauthorized");
  if (request.method !== "POST") return plain(405, "Streamable HTTP MCP accepts POST JSON-RPC only.", { allow: "POST" });
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return plain(415, "Streamable HTTP MCP requires application/json.");
  const accept = request.headers.get("accept") ?? "";
  if (!accept.includes("application/json") || !accept.includes("text/event-stream")) {
    return plain(406, "Streamable HTTP MCP requires Accept: application/json and text/event-stream.");
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return plain(400, "Streamable HTTP MCP requires a JSON-RPC body.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return plain(400, "Streamable HTTP MCP requires one JSON-RPC object.");
  const message = body as Record<string, unknown>;
  if (message["jsonrpc"] !== "2.0" || typeof message["method"] !== "string") {
    return plain(400, "Streamable HTTP MCP requires a JSON-RPC request.");
  }
  const method = message["method"];
  const id = message["id"] ?? null;
  if (method === "notifications/initialized" || method.startsWith("notifications/")) return new Response(null, { status: 202 });
  if (method === "initialize") {
    return rpc(id, {
      protocolVersion: PROTOCOL,
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "temp-agency-think-tank", version: "1.0.0" },
      instructions: "Independent QC for the Think Tank. Read and propose only. This server does not place orders.",
    });
  }
  if (method === "ping") return rpc(id, {});
  if (method === "tools/list") return rpc(id, toolCatalog());
  if (method !== "tools/call") return rpcError(id, -32601, "Method not found.");

  const params = message["params"];
  const name = params && typeof params === "object" ? String((params as { name?: unknown }).name ?? "") : "";
  const args = argsOf(params);
  const denied = museToolDenied(name, args);
  const audit = deps.audit ?? defaultAudit;
  if (denied || !(MUSE_TOOLS as readonly string[]).includes(name)) {
    await audit(denied ? "denied" : "unknown", `${name || "unnamed"} ${denied ?? "not available"}`);
    return rpcError(id, -32602, denied ?? "Tool not available.");
  }
  try {
    const call = deps.callTool ?? ((tool, toolArgs) => defaultCall(tool as MuseToolName, toolArgs));
    const value = await call(name, args);
    await audit(name, `${name} ok`);
    return rpc(id, toolText(value));
  } catch (error) {
    const detail = error instanceof Error ? error.message : "The tool did not finish.";
    await audit(name, `${name} failed`);
    return rpc(id, toolText({ error: scrubMuseText(detail) }, true));
  }
}
