/**
 * One-off (2026-11-01, founder-approved): raise the founder's $4 live stake to
 * $6 on his Re-entry strategies through the one validated save, as reversible
 * versions (`saveReentryVersioned`). Nothing else changes. Also reads Kraken's
 * minimum order (ordermin/costmin + his fee buffer) for BTC, ETH and SOL.
 * Run: bun scripts/founder-stake-6.ts [--apply]
 */
import { createClient } from "@supabase/supabase-js";

const FOUNDER = "1779e591-4acf-4c22-afe2-e2deefb75d94";
const FROM = 4;
const TO = 6;

async function main() {
  const apply = process.argv.includes("--apply");
  const db = createClient(process.env["SUPABASE_URL"]!, process.env["SUPABASE_SERVICE_ROLE_KEY"]!, { auth: { persistSession: false } });
  const { data: rows, error } = await db.from("strategies").select("id,name,kind,armed,params").eq("user_id", FOUNDER).order("created_at");
  if (error) throw new Error(error.message);
  const out: unknown[] = [];
  const { saveReentryVersioned } = await import("../src/lib/strategy-store.server");
  for (const s of rows ?? []) {
    const rules = ((s.params as { rules?: { asset: string; max_stake_usd: number }[] } | null)?.rules ?? []);
    const stakes = [...new Set(rules.map((r) => Number(r.max_stake_usd)))];
    const isFour = stakes.length > 0 && stakes.every((v) => v === FROM);
    if (!isFour) { out.push({ id: s.id.slice(0, 8), name: s.name, stakes, action: "unchanged" }); continue; }
    if (s.kind !== "reentry") { out.push({ id: s.id.slice(0, 8), name: s.name, stakes, action: "skipped: not a Re-entry rule strategy" }); continue; }
    if (!apply) { out.push({ id: s.id.slice(0, 8), name: s.name, stakes, action: `would raise to $${TO}` }); continue; }
    const r = await saveReentryVersioned(FOUNDER, s.id, { max_stake_usd: TO }, `holder raised the live stake from $${FROM} to $${TO} (founder, 2026-11-01)`);
    out.push({ id: s.id.slice(0, 8), name: s.name, armed: s.armed, from: FROM, to: TO, result: r });
  }
  const { krakenMinimumsFor } = await import("../src/lib/kraken-minimums.server");
  const mins = await krakenMinimumsFor(FOUNDER, ["BTC", "ETH", "SOL"]);
  console.log(JSON.stringify({ strategies: out, krakenMinimums: mins.map((m) => ({ ...m, clears6: m.minOrderUsd === null ? null : TO >= m.minOrderUsd })) }, null, 1));
}
main().catch((e) => { console.error(e); process.exit(1); });
