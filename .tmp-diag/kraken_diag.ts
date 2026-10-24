import { loadKraken } from "@/lib/kraken-credentials.server";
import { privatePost } from "@/lib/kraken.server";
const U = "1779e591-4acf-4c22-afe2-e2deefb75d94";
const s = await loadKraken(U);
if (!s?.key) { console.log("no key"); process.exit(0); }
console.log("canTrade", s.canTrade, "label", s.accountLabel);
const k = s.key;
const bal = await privatePost<Record<string, unknown>>("BalanceEx", {}, k);
console.log("BalanceEx", JSON.stringify(bal));
const oo = await privatePost<{ open: Record<string, any> }>("OpenOrders", {}, k);
console.log("OpenOrders", JSON.stringify(Object.entries(oo.open ?? {}).map(([id, o]) => ({ id, d: o.descr?.order, vol: o.vol, exec: o.vol_exec, status: o.status, userref: o.userref }))));
const th = await privatePost<{ trades: Record<string, any>; count: number }>("TradesHistory", { start: String(Math.floor(Date.parse("2026-10-20T00:00:00Z") / 1000)) }, k);
console.log("Trades count", th.count);
for (const [id, t] of Object.entries(th.trades ?? {})) console.log("T", id, new Date(t.time * 1000).toISOString(), t.pair, t.type, t.ordertype, t.price, t.vol, t.cost, t.fee, t.ordertxid);
const lg = await privatePost<{ ledger: Record<string, any>; count: number }>("Ledgers", { start: String(Math.floor(Date.parse("2026-10-20T00:00:00Z") / 1000)) }, k);
console.log("Ledger count", lg.count);
for (const [id, l] of Object.entries(lg.ledger ?? {})) console.log("L", new Date(l.time * 1000).toISOString(), l.type, l.subtype, l.asset, l.amount, l.fee, l.balance, l.refid);
