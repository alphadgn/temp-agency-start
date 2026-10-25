import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { foldFinancial } from "@/domain/financial";
const { data } = await supabaseAdmin.from("employment_events").select("payload,type,temp_id").eq("user_id", "1779e591-4acf-4c22-afe2-e2deefb75d94").eq("type", "financial_result").limit(5000);
const events = (data ?? []).map((r) => r.payload as never);
const f = foldFinancial(25, events);
const pm = f.positions.filter((p) => !p.settled && p.outcome !== null);
console.log("positions folded", f.positions.length, "open prediction-market rows shown:", pm.length, pm.map((p) => p.market));
const { data: pos } = await supabaseAdmin.from("positions").select("pair,status,mode").eq("user_id", "1779e591-4acf-4c22-afe2-e2deefb75d94").in("status", ["open", "pending_entry"]);
console.log("truly open spot positions:", pos);
