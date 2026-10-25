import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { firstCrossings, planVerdict } from "@/domain/plan-vs-result";
import { fetchAllPages } from "@/lib/paged";
const { data: rows } = await supabaseAdmin.from("positions").select("*").eq("user_id", "1779e591-4acf-4c22-afe2-e2deefb75d94").eq("mode", "live");
for (const p of rows ?? []) {
  const from = Date.parse(p.opened_at!); const to = p.closed_at ? Date.parse(p.closed_at) + 60_000 : Date.now();
  const cs = await fetchAllPages((a, b) => supabaseAdmin.from("candles").select("open_time,high,low").eq("pair", p.pair).eq("interval_minutes", 1).gte("open_time", new Date(from - 60_000).toISOString()).lt("open_time", new Date(to).toISOString()).order("open_time", { ascending: true }).range(a, b), 50_000);
  const candles = cs.map((c) => ({ t: Date.parse(c.open_time), h: Number(c.high), l: Number(c.low) }));
  const x = firstCrossings({ side: "long", stop: Number(p.stop_price), target: p.target_price === null ? null : Number(p.target_price), candles, fromMs: from, toMs: to, intervalMs: 60_000 });
  const recordedLate = /had already sold/.test(p.last_note ?? "") && p.last_evaluated_at ? Date.parse(p.last_evaluated_at) : null;
  const v = planVerdict({ side: "long", status: p.status, stop: Number(p.stop_price), target: p.target_price === null ? null : Number(p.target_price), closeReason: p.close_reason, exitAtMs: Date.parse(p.closed_at!), exitPrice: null, recordedAtMs: recordedLate, crossings: x, lastNote: p.last_note, venueName: "Kraken" });
  console.log(p.pair, candles.length, "stop hit", x.stopHitAtMs ? new Date(x.stopHitAtMs).toISOString() : null, "|", v.verdict);
}
