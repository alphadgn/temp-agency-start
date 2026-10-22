import { parseStrategyCsv, strategyVenueOf } from "@/domain/strategy";
import { insertUserStrategy } from "@/lib/strategy-store.server";
import { supabaseAdmin as db } from "@/integrations/supabase/client.server";

const USER = "1779e591-4acf-4c22-afe2-e2deefb75d94";
const { data: existing } = await db.from("strategies").select("id").eq("user_id", USER).eq("name", "My Kraken strategy");
if ((existing ?? []).length > 0) { console.log("already exists", existing); process.exit(0); }
const headers = "asset,direction,min_days,max_days,min_liquidity_usd,min_volume24h_usd,edge_floor_points,max_stake_usd,max_shares,outcome,max_open_positions,daily_cap_usd,slippage_points,slippage_bps,spot_edge_floor_points,spot_entry,rsi_buy_below,rsi_sell_above,stop_loss_pct,take_profit_pct,venue,notes";
const row = (a: string) => `${a},any,1,30,10000,2500,6,6,200,auto,3,150,3,50,1.5,dip,30,70,5,3,kraken,${a} vs USDC: dip of 1.5% below the hourly mean or RSI at or below 30`;
const csv = [headers, row("BTC"), row("ETH"), row("SOL")].join("\n");
const parsed = parseStrategyCsv(csv);
if (!parsed.headersMatch || parsed.rejected.length > 0 || parsed.rules.length !== 3) { console.log(parsed); throw new Error("parse failed"); }
const r = await insertUserStrategy(USER, { name: "My Kraken strategy", source: "csv", rawCsv: csv, rawText: null, rules: parsed.rules });
console.log("saved", r.id, "venue", strategyVenueOf(r.rules), JSON.stringify(r.rules[0]));
const { data: row2 } = await db.from("strategies").select("id,name,source,armed,kind,mode").eq("id", r.id).single();
console.log(row2);
