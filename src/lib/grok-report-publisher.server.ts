import { createHmac } from "node:crypto";
import { isPositiveGrokReport, MUSE_RELAY_INSTRUCTIONS } from "@/domain/grok-relay";
import { grokRelayStore, type GrokRelayStore } from "@/lib/grok-relay-store.server";

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function numeric(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
export async function publishPositiveGrokReport(cycleId: string, deps: {
  store?: GrokRelayStore; url?: string; token?: string; fetch?: typeof fetch;
} = {}): Promise<{ sent: boolean; published?: boolean }> {
  const store = deps.store ?? grokRelayStore;
  const context = await store.context(cycleId);
  const cycle = record(context["cycle"]);
  const stages = record(cycle["stages"]);
  const packets = Array.isArray(context["packets"]) ? context["packets"].map(record) : [];
  const score = record(cycle["live_indicator_scorecard"]);
  const passed = packets.filter(p => p["setup"] === true && p["base_passed"] === true && p["researcher_status"] === "passed" && p["fact_check_status"] === "passed" && p["qc_status"] === "passed" && p["qc_recheck_fails"] === 0).length;
  const positive = isPositiveGrokReport({
    status: String(cycle["status"] ?? ""), chiefCompleted: record(stages["chief_of_staff"])["status"] === "completed",
    passedSetups: Math.max(passed, numeric(cycle["passed_count"]) ?? 0),
    sentBack: numeric(cycle["sent_back_count"]) ?? 0, stricken: numeric(cycle["stricken_count"]) ?? 0,
    baselineDelta: numeric(score["baseline_delta"]), winRate: numeric(score["win_rate"]),
  });
  if (!positive) return { sent: false, published: false };
  const row = await store.insert({ thread: "main", sender: "chief_of_staff", kind: "positive_report", cycle_id: cycleId,
    body: JSON.stringify({ event: "positive_think_tank_report", cycle_id: cycleId, report: cycle, passed_setups: passed, context_tool: "get_think_tank_context", guidance: MUSE_RELAY_INSTRUCTIONS }).slice(0, 20000) });
  if (!row) return { sent: false, published: false };
  const url = deps.url ?? process.env["MUSE_GROK_WEBHOOK_URL"] ?? process.env["MUSE_CYCLE_WEBHOOK_URL"] ?? "";
  const token = deps.token ?? process.env["GROK_RELAY_TOKEN"] ?? "";
  // No listener configured means durable pull delivery, not a pretend notification.
  if (!url || !token) return { sent: false, published: true };
  let target: URL;
  try { target = new URL(url); } catch { return { sent: false, published: true }; }
  if (target.protocol !== "https:" || target.username || target.password) return { sent: false, published: true };
  const body = JSON.stringify({ event: "positive_think_tank_report", cycle_id: cycleId, message_id: row.id, thread: "main", mcp_path: "/api/public/grok-relay-mcp" });
  try {
    const response = await (deps.fetch ?? fetch)(target, { method: "POST", redirect: "manual", signal: AbortSignal.timeout(4000),
      headers: { "content-type": "application/json", authorization: `Bearer ${token}`, "x-muse-signature": createHmac("sha256", token).update(body).digest("hex") }, body });
    return { sent: response.ok, published: true };
  } catch { return { sent: false, published: true }; }
}
