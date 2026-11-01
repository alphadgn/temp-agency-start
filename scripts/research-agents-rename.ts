/**
 * One-off (2026-11-01, founder): tournament candidates are "research agents".
 * Renames the founder's Re-entry agents to Re-entry1..5 (sweep order) and
 * Re-entry6 (limit + trail), logs each rename, and logs the Kalshi research
 * agent as paused until he opts in to prediction-market betting (its budget
 * stays on it). Idempotent.
 * Run: bun scripts/research-agents-rename.ts
 */
import { createClient } from "@supabase/supabase-js";

const FOUNDER = "1779e591-4acf-4c22-afe2-e2deefb75d94";
const RENAMES: Record<string, string> = {
  "reentry-sweep-1": "Re-entry1",
  "reentry-sweep-2": "Re-entry2",
  "reentry-sweep-3": "Re-entry3",
  "reentry-sweep-4": "Re-entry4",
  "reentry-sweep-5": "Re-entry5",
  "reentry-limit-trail-paper": "Re-entry6",
};

async function main() {
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const { data: cands, error } = await db.from("paper_tournament_candidates").select("id,slot,name,category,status,budget_usd").eq("user_id", FOUNDER);
  if (error) throw new Error(error.message);
  const out: unknown[] = [];
  for (const c of cands ?? []) {
    const to = RENAMES[c.slot];
    if (to && c.name !== to) {
      const { error: e1 } = await db.from("paper_tournament_candidates").update({ name: to }).eq("id", c.id);
      if (e1) throw new Error(e1.message);
      await db.from("paper_tournament_log").insert({ user_id: FOUNDER, kind: "renamed", candidate_id: c.id, detail: `${c.name} is now ${to}` });
      out.push({ from: c.name, to });
    }
  }
  const { data: prof } = await db.from("profiles").select("prediction_markets_on").eq("id", FOUNDER).single();
  if (prof?.prediction_markets_on !== true) {
    for (const c of (cands ?? []).filter((x) => x.category === "prediction" && x.status === "running")) {
      const { data: already } = await db.from("paper_tournament_log").select("id").eq("candidate_id", c.id).eq("kind", "paused").limit(1);
      if (already && already.length > 0) continue;
      await db.from("paper_tournament_log").insert({
        user_id: FOUNDER, kind: "paused", candidate_id: c.id,
        detail: `${c.name} paused: prediction-market betting is off for this holder. Its $${Number(c.budget_usd).toFixed(2)} budget stays reserved for it`,
      });
      out.push({ paused: c.name, budget: c.budget_usd });
    }
  }
  console.log(JSON.stringify(out, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
