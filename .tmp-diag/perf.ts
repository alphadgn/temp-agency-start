import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { parseFillPayload } from "@/domain/fills";
import { foldTotalLine, windowFor } from "@/domain/performance";
import { marksFor } from "@/lib/marks.server";
const { data } = await supabaseAdmin.from("employment_events").select("payload,at").eq("user_id", "1779e591-4acf-4c22-afe2-e2deefb75d94").eq("type", "fill").order("at");
console.log("fill rows", data?.length);
for (const r of data ?? []) { const p = r.payload as Record<string, unknown>; console.log(r.at, p.side, p.symbol, p.size, p.price, p.mode, p.venue, p.realisedUsd, p.orderId, p.strategyId ?? "", parseFillPayload(p) ? "ok" : "UNPARSED"); }
const fills = (data ?? []).map((r) => parseFillPayload(r.payload as never)).filter(Boolean) as never[];
for (const range of ["7d", "30d", "all"] as const) {
  try {
    const win = windowFor(range as never, Date.now(), null);
    const marks = await marksFor(fills, win.startMs, win.endMs);
    const l = foldTotalLine("mine_live", fills.filter((f: { mode: string }) => f.mode === "live"), win, marks, 0.004);
    console.log(range, "carry", l.carryInUsd, "current", JSON.stringify(l.current));
  } catch (e) { console.log(range, "err", (e as Error).message); }
}
