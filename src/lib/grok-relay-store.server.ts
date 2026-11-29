import { scrubMusePayload } from "@/domain/muse-qc";

export type GrokRelayRow = {
  id: number; thread: string; sender: string; body: string; kind: string;
  request_id: string | null; reply_to: number | null; cycle_id: string | null;
  approval_note: string | null; created_at: string;
};
export type GrokInsert = Pick<GrokRelayRow, "thread" | "sender" | "body" | "kind"> & Partial<Pick<GrokRelayRow, "request_id" | "reply_to" | "cycle_id" | "approval_note">>;
export interface GrokRelayStore {
  insert(row: GrokInsert): Promise<GrokRelayRow | null>;
  byId(id: number): Promise<GrokRelayRow | null>;
  request(id: string): Promise<GrokRelayRow | null>;
  reply(id: number): Promise<GrokRelayRow | null>;
  claim(id: number): Promise<boolean>;
  existingReplyTargets(ids: readonly number[]): Promise<Set<number>>;
  read(thread: string, after: number, limit: number): Promise<GrokRelayRow[]>;
  recent(thread: string, limit: number): Promise<GrokRelayRow[]>;
  threads(): Promise<unknown>;
  context(cycleId?: string): Promise<Record<string, unknown>>;
}
const COLS = "id,thread,sender,body,kind,request_id,reply_to,cycle_id,approval_note,created_at";
async function client() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}
function check(error: unknown) { if (error) throw new Error("Relay storage unavailable."); }
export const grokRelayStore: GrokRelayStore = {
  async insert(row) {
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").insert(row).select(COLS).single();
    if (error?.code === "23505") return null;
    check(error); return data;
  },
  async byId(id) {
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").select(COLS).eq("id", id).maybeSingle();
    check(error); return data;
  },
  async request(id) {
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").select(COLS).eq("request_id", id).maybeSingle();
    check(error); return data;
  },
  async reply(id) {
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").select(COLS).eq("reply_to", id).maybeSingle();
    check(error); return data;
  },
  async claim(id) {
    const db = await client();
    const { data, error } = await db.rpc("claim_grok_relay_work", { p_message_id: id });
    check(error);
    return data === true;
  },
  async existingReplyTargets(ids) {
    if (!ids.length) return new Set();
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").select("reply_to").in("reply_to", [...ids]);
    check(error);
    const out = new Set<number>();
    for (const row of data ?? []) {
      if (typeof row.reply_to === "number") out.add(row.reply_to);
    }
    return out;
  },
  async read(thread, after, limit) {
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").select(COLS).eq("thread", thread).gt("id", after).order("id", { ascending: true }).limit(limit);
    check(error); return data ?? [];
  },
  async threads() {
    const db = await client();
    const { data, error } = await db.rpc("grok_relay_thread_heads");
    check(error); return data;
  },
  async recent(thread, limit) {
    const db = await client();
    const { data, error } = await db.from("grok_relay_messages").select(COLS).eq("thread", thread).order("id", { ascending: false }).limit(limit);
    check(error); return (data ?? []).reverse();
  },
  async context(cycleId) {
    const db = await client();
    let query = db.from("think_tank_cycles").select("id,slot_key,scheduled_for,status,stages,raw_source_refs,live_indicator_scorecard,passed_count,sent_back_count,stricken_count,report_summary");
    if (cycleId) query = query.eq("id", cycleId);
    const { data: cycle, error } = await query.order("scheduled_for", { ascending: false }).limit(1).maybeSingle();
    check(error);
    if (cycleId && !cycle) throw new Error("Think Tank report not found.");
    const refs = cycle?.raw_source_refs;
    const source = refs && typeof refs === "object" && !Array.isArray(refs) ? refs["scan_research_packets"] : null;
    const runId = source && typeof source === "object" && !Array.isArray(source) && typeof source["run_id"] === "string" ? source["run_id"] : cycle?.slot_key;
    const packets = runId ? await db.from("scan_research_packets").select("id,run_id,asset,pair,researcher_status,fact_check_status,qc_status,qc_recheck_fails,base_passed,setup,checklist,deep_check,created_at").eq("run_id", runId).order("created_at", { ascending: false }).limit(40) : { data: [], error: null };
    const observations = runId ? await db.from("market_conditions").select("run_id,asset,price,lean,confidence,entry_idea,invalidation,reason,indicators,created_at").eq("run_id", runId).limit(40) : { data: [], error: null };
    const latest = await db.from("market_conditions").select("run_id,asset,price,lean,confidence,entry_idea,invalidation,reason,indicators,created_at").order("created_at", { ascending: false }).limit(40);
    check(packets.error); check(observations.error); check(latest.error);
    const scrub = (v: unknown) => scrubMusePayload(v);
    return { fetched_at: new Date().toISOString(), cycle: scrub(cycle), packets: scrub(packets.data), report_market_conditions: scrub(observations.data), latest_market_conditions: scrub(latest.data), evidence_scope: "Bounded stored public research, not a fresh venue quote. Check each created_at. No holder balances, private trades, or credentials.", authority: "research_only" };
  },
};
