import { syncCandles, extendCandlesFromTrades } from "@/lib/candles.server";
const r = await syncCandles(Date.now(), { force: true });
console.log("ohlc", r);
let pages = 0, built = 0;
const until = Date.now() + Number(process.argv[2] ?? 40) * 1000;
while (Date.now() < until) {
  const e = await extendCandlesFromTrades(6);
  pages += e.pages; built += e.candles;
  if (e.notes.length) console.log(e.notes.join("\n"));
  if (e.pages === 0) break;
  await new Promise((r) => setTimeout(r, 1500));
}
console.log("trades pages", pages, "candles built", built);
