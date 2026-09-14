import { assetPairs, ohlcCloses } from "@/lib/kraken.server";
import { backtestSpot } from "@/domain/backtest";
const specs = await assetPairs();
console.log([...specs.keys()].filter(k=>/BTC|XBT/.test(k)).slice(0,10));
for (const p of ["BTC/USD","XBT/USD","ETH/USD"]) {
  const s = specs.get(p); if(!s){console.log(p,"missing");continue;}
  for (const iv of [60,1440]) {
    const c = await ohlcCloses(s, iv);
    for (const floor of [0.5,1,2,4,6,8]) {
      const r = backtestSpot(p, c, {edgeFloorPoints:floor, feeRate:0.0026, stakeUsd:50, maxBars:48});
      console.log(p, iv, "floor", floor, "bars", c.length, "trades", r.trades.length, "net", r.netPnlUsd.toFixed(2), "hit", r.hitRate);
    }
  }
}
