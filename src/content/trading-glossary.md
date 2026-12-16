# TEMP Agency Trading Glossary

Reference for the automated strategies trading **Kraken spot**, **Kalshi perpetuals** (crypto, gold, silver, oil, US index), and **Kalshi/Polymarket prediction markets**. Every entry cites a page that was read or a search result that was seen (2026-10-24). "Computable" is judged against **free public data only**. Market-integrity terms are listed so the app can **detect and avoid** manipulated conditions. They are never strategies to run.

Entry format: **Def** = plain-English definition · **Use** = practical example · **Calc** = can the app compute it? · **Src** = sources (full URLs in the Source index at the end). Career-track role titles in section 11 have Def and Use only: they have no computable Calc, so Calc is omitted, and they cite no external source.

## 1. Price levels & structure
**Support and resistance** — Def: support is a price "floor" that tends to stop declines; resistance is a "ceiling" that tends to stop rallies. Use: BTC bounces three times near $60k, so treat $60k as support, buy near it with a stop just below, and stop relying on it after a decisive close below. Calc: yes, Kraken OHLC (clustered swing pivots or volume-profile POC). Src: [binance-sr], [capital-br]
**Trend** — Def: Dow Theory; an uptrend is higher highs and higher lows, a downtrend is lower highs and lower lows, and mixed swings form a range. Use: allow longs only while the last confirmed swing low is a higher low. Calc: yes, Kraken OHLC. Src: [lux-swing]
**Higher highs / higher lows** — Def: each confirmed swing is compared with the previous swing of the same type. Use: in an uptrend, the most recent HL is the stop location. Calc: yes. Src: [lux-swing]
**Swing high / swing low (pivot)** — Def: a local extreme confirmed by N bars on each side. Use: a 5-bar pivot low marks the pullback stop; a break of the last swing high is a break of structure. Calc: yes; it lags by N bars, so never use it before confirmation. Src: [lux-swing]
**Breakout** — Def: price moving through a key level with momentum and above-normal volume. Use: ETH closes above its range high with RVOL above 2; enter, or wait for the retest. Calc: partly. A spot rule can require a breakout entry, and the Hedge Point records a breakout. The Think Tank scan does not score a standalone breakout. Src: [capital-br], [sc-rvol]
**Retest (role reversal)** — Def: price returns to a level it just broke; old resistance becomes support. Use: a limit buy near the broken level with a stop under the retest low. Calc: partly. Perfect Pullback and the Hedge Point record a retest. The Think Tank scan does not score a role reversal on its own. Src: [capital-br]
**Pullback** — Def: a temporary move against the trend. Use: buy the 20 EMA pullback on low RVOL. Calc: yes. Src: [capital-br], [sc-rvol]
**Volume profile / POC** — Def: volume traded by price; the POC is the highest-volume price; the value area holds about 70% of volume. Use: fade rejections outside the value area toward the POC. Calc: yes, from the review lookback: each bar's volume is spread across its range, POC is the fullest bin, the value area is 70%, and high- and low-volume nodes are the bins far from the average. Src: [crosstrade-vp]
**CME gap** — Def: the price range left when CME Bitcoin futures reopen after a weekend break. Crypto futures trade 24/7 from 2026-05-29, so no new weekend gap forms after that date. Use: the nearest unfilled gap above and below is a magnet and a target for BTC and for pairs whose closes move with BTC. A gap is confluence, not a gate. Calc: yes, from free public CME Bitcoin daily candles. Each stored gap has its range, open date and fill status: unfilled, partially filled, or filled once later prices trade through the range.
**Regime** — Def: the prevailing state (trend vs range, high vs low volatility, long vs short gamma). Long gamma tends to be calm and mean-reverting; short gamma tends to trend. Use: switch modules when realized volatility jumps or price is below the gamma flip. Calc: partly; volatility and trend from Kraken, gamma for BTC/ETH via Deribit. Src: [bs-gamma], [wsm-volclust]
**Mean reversion** — Def: prices tend to return toward an average after large deviations. Use: buy 2σ below the 20-period mean with RSI under 30 and exit at the mean; disable in strong trends. Calc: yes. Src: [nasdaq-mr]
**Capitulation** — Def: a final flush of selling at a loss on accelerating volume, usually confirmed only in hindsight. Use: a volume spike plus a long lower wick is a watch signal only. Calc: partly; on-chain metrics need a paid feed. Src: [bit-cap]
**Divergence** — Def: price makes a new extreme that RSI, MACD or CVD does not confirm. Use: a higher high in price with a lower high in CVD means tighten the stop. Calc: yes. Src: [fid-rsi], [wiki-macd], [lux-cvd]
**Confluence** — Def: several independent signals agreeing. Use: enter only when support, a VWAP reclaim and positive flow align. Calc: yes. Src: [bs-flow]
**Pattern analogues (kNN)** — Def: find the k most similar historical windows to the current state and use what followed as scenarios, "not a prediction". Use: z-score the last 48 1h returns; if more than 65% of the 20 nearest analogues rose over 12h, tilt long (walk-forward validated). Calc: yes. Src: [lux-knn]
**Volatility clustering** — Def: large moves cluster (ARCH/GARCH). Use: after a shock bar, widen ATR stops and cut size. Calc: yes. Src: [wsm-volclust]

## 2. Indicators
**RSI** — Def: RSI = 100 − 100/(1 + avg gain/avg loss); above 70 is overbought, below 30 oversold, and it can stay extreme in trends. Use: a mean-reversion entry needs RSI(14) below 30 at support. Calc: yes. Src: [fid-rsi]
**SMA / EMA** — Def: an equal-weighted vs a recency-weighted average; EMA = (close − prevEMA)·2/(X+1) + prevEMA. Use: a 50/200 SMA trend filter plus a 20 EMA pullback entry. Calc: yes. Src: [brit-ma]
**VWAP** — Def: Σ(price·qty)/Σqty over a session; a benchmark and an indicator. Use: long only above session VWAP, and measure fills against VWAP. Calc: yes. Src: [wiki-vwap]
**ATR** — Def: TR = max(H−L, |H−prevC|, |L−prevC|), Wilder-smoothed over N = 14. Use: stop = entry − 2·ATR; size = risk$/(2·ATR). Calc: yes. Src: [wiki-atr]
**Bollinger Bands** — Def: the 20 SMA ± 2σ; narrow bands mean a squeeze. Use: squeeze then a close outside the band on volume means breakout; a lower-band tag in a range is mean reversion. Calc: yes. Src: [fid-bb]
**MACD** — Def: EMA12 − EMA26, signal = EMA9, histogram = MACD − signal. Use: a histogram flip in the trend direction confirms a pullback entry. Calc: yes. Src: [wiki-macd]
**Relative volume (RVOL)** — Def: bar volume ÷ the average of prior bars; spikes of 4 or more at extremes can mark reversals. Use: require RVOL ≥ 2 for breakouts. Calc: yes, last completed bar divided by the average of the previous 50 bars. Src: [sc-rvol]
**Implied volatility** — Def: the volatility that makes the option model match the market price. Use: IV far above RV means expensive hedges and chop; rising IV before events means cut size. Calc: BTC/ETH via the Deribit ticker; not free for gold, oil or indices. Src: [nasdaq-iv], [deribit-tick]

## 3. Order flow & liquidity
**Order flow / flow analytics** — Def: analysis of aggressive trading (signed volume, imbalance, CVD, large prints). BigShort splits it into FastFlow (algorithmic) and MomoFlow (discretionary/retail). Use: confirm breakouts only if aggressive buy notional dominates. Calc: yes for Kraken (trades carry b/s). Src: [kraken-trades], [lux-cvd], [bs-flow]
**Aggressor side** — Def: the side that crossed the spread (lifting the ask is a buy). Use: count only aggressor buys as demand at support. Calc: yes (Kraken b/s, m/l). Src: [kraken-trades], [lux-cvd]
**Buy/sell imbalance** — Def: aggressive buy volume minus sell volume, normalized. Use: F > +0.3 at support is a long trigger; F < −0.3 while price rises means absorption. Calc: yes. Src: [lux-cvd]
**CVD** — Def: the running sum of per-bar delta from an anchor; read its slope and divergences. Use: price makes a new high while CVD falls, so skip longs. Calc: yes. Src: [lux-cvd]
**FastFlow / MomoFlow** — Def: BigShort's proprietary algorithmic vs emotional-retail flow; MomoFlow is often inverse. Use: a conceptual fade of crowded retail flow at extremes. Calc: no (proprietary); approximate with a large vs small trade split. Src: [bs-flow]
**Liquidity** — Def: how readily orders are absorbed without moving price. Use: skip pairs whose 1% depth is under 20× the order. Calc: yes (Kraken Depth, Kalshi orderbook). Src: [ledger-depth], [kraken-hist]
**Bid-ask spread** — Def: best ask − best bid; on Kalshi, YES ask = $1 − best NO bid. Use: reject Kalshi entries with a spread above 3¢ when the edge is 5¢. Calc: yes. Src: [ledger-depth], [kalshi-ob]
**Order book depth** — Def: resting limit orders by level. Use: walk the book to estimate fill cost before sending. Calc: yes. Src: [ledger-depth], [kraken-hist], [kalshi-margin-ob]
**Slippage** — Def: intended price vs fill price. Use: the backtest charges modeled slippage, and live trading logs fill − signal price. Calc: yes. Src: [pepper-slip], [wiki-vwap]

## 4. Positioning & derivatives
**Participant positioning** — Def: how trader groups are positioned (net long/short, leverage, crowding), via COT, OI, long/short ratio and funding. Use: crowded longs raise long-squeeze risk, so cut long size. Calc: partly. Src: [cme-cot], [coinglass-ls], [btc-liq]
**Commitments of Traders** — Def: the CFTC's weekly open interest by trader class (Legacy, Disaggregated for metals and energy, TFF for financials); as of Tuesday, released Friday at 3:30pm ET. Use: managed money at a multi-year net long in gold means don't chase. Calc: yes, but weekly and stale, so a slow filter only. Src: [cftc-cot], [cme-cot]
**Open interest** — Def: contracts still open. Rising OI in a trend confirms it; falling OI weakens it. Use: price up with OI up = new longs; price up with OI down = short covering. Calc: yes (Kraken Futures tickers, Deribit). Src: [cme-oi], [kraken-fut-tick], [deribit-bs]
**Long/short ratio** — Def: net-long ÷ net-short accounts; contrarian at extremes. Calc: no (needs a third-party aggregator). Src: [coinglass-ls]
**Funding rate** — Def: periodic perp payments between longs and shorts; positive means longs pay. On Kalshi it's every 8h (12AM/8AM/4PM ET), capped at ±2%. Use: high positive funding plus rising OI means crowded longs, so avoid holding through funding. Calc: yes (Kraken Futures, Deribit, Kalshi). Src: [kalshi-fund], [kraken-fut-tick], [deribit-tick], [allium-fund]
**Perpetual futures** — Def: no-expiry futures tied to an index via funding; Kalshi BTCPERP is 1/10,000 BTC, 24/7, up to 6×. Use: express shorts via perps instead of spot. Calc: yes for the Kraken perp funding, open interest and mark the scan reads. The app does not trade the perpetual. Src: [kalshi-perp], [defirate]
**Leverage** — Def: exposure ÷ margin; it amplifies both ways (at 6×, a ~17% adverse move wipes the margin). Use: keep the ATR stop well inside the liquidation distance. Calc: yes, as the 5x through 100x distance in the liquidation cluster projection. The app does not place a leveraged order. Src: [kalshi-perp], [btc-liq]
**Margin: isolated vs cross** — Def: isolated caps the loss at the position's collateral; cross shares the balance. Use: run each perp position isolated. Calc: no. The app does not read isolated or cross margin. Src: [orderly-iso], [kalshi-perp]
**Liquidation price** — Def: the price where collateral hits maintenance and the position is force-closed. Use: reject orders whose stop is beyond liquidation. Calc: yes, as the 5x, 10x, 25x, 50x and 100x bands in the liquidation cluster projection. The app does not set leverage on an order. Src: [btc-liq], [kalshi-perp]
**Mark vs index price** — Def: the index is a multi-venue reference (Kalshi uses CF BRTI); the mark is the fair value used for PnL and liquidations. Use: trigger risk on the mark, not on wicks. Calc: yes. Src: [orderly-mark], [kraken-fut-tick], [kalshi-perp]
**Basis** — Def: futures/perp price − spot; a premium is contango, a discount backwardation. Use: perp premium spikes mean overheated longs. Calc: yes. Src: [sharpe-basis], [cme-contango]
**Short squeeze** — Def: shorts forced to buy back push price higher, forcing more covering. Use: negative funding, high OI and a break above resistance on buy imbalance mean don't short. Calc: partly (proxies). Src: [wiki-ss]
**Long squeeze** — Def: longs dumping into a falling market. Use: positive funding, falling price and falling OI mean stand aside on longs. Calc: partly. Src: [wiki-ls]
**Liquidation cascade** — Def: forced sales trigger more liquidations, worse in thin liquidity. Use: a sudden OI drop with a price gap and wide spreads is a confluence warning. Calc: yes for the proxy: open interest down more than 5% in 15 minutes, a move larger than 3 ATR, and a spread wider than 3× the median of stored spreads. Src: [btc-liq]
**Liquidation cluster projection** — Def: an estimate of where leveraged positions would be forced out, from open interest, funding and recent prices at standard leverage bands. It is not a tape of real liquidations. Use: the nearest large cluster above and below is a target and a risk zone. Calc: yes, labelled as a projection from Kraken Futures. When the owner has added a Coinglass key as a server secret, that heatmap is used instead and the source is labelled.

## 5. Options & dealer flows
**Greeks** — Def: delta (price per $1 move), gamma (change in delta), theta (decay), vega (IV sensitivity). Calc: BTC/ETH via Deribit greeks. Src: [schwab-greeks], [deribit-tick]
**Dealer hedging** — Def: market makers delta-hedge customer options by trading the underlying; concentrated OI can move price. Use: near big expiries, expect pinning (long gamma) or acceleration (short gamma). Calc: partly. Src: [bs-gamma], [cboe-gamma]
**Delta hedging** — Def: trading the underlying to offset an options book's delta; gamma drives the rebalancing, largest for short-dated ATM options. Calc: partly (BTC/ETH). Src: [cboe-gamma]
**Gamma exposure (GEX) / gamma regime / gamma flip** — Def: aggregate dealer gamma by strike. Positive means dealers sell rallies and buy dips (dampening, pinning); negative means they chase (amplifying). The flip is where net gamma crosses zero. Use: positive regime runs mean reversion; negative regime widens stops and favours breakouts. Calc: partly; BTC/ETH via Deribit under the *assumption* that dealers are short calls and long puts; others need paid data. Src: [bs-gamma], [cboe-gamma], [deribit-bs]
**Call wall / put wall / pinning** — Def: the strikes with the most call or put gamma; they act as resistance or support, and a break through can accelerate. Use: set the TP just under the call wall. Calc: partly (BTC/ETH). Src: [bs-gamma]
**Max pain** — Def: the strike where the most option value expires worthless; a weak, unproven magnet. Use: final hours before a BTC/ETH expiry, with confluence only. Calc: yes (BTC/ETH). Src: [oa-maxpain], [deribit-bs]
**Put/call ratio** — Def: put ÷ call volume, contrarian; equities read >1.2 as fear and <0.7 as complacency. Calc: BTC/ETH via Deribit. Src: [aaii-pcr], [deribit-bs]

## 6. Market integrity (detect and avoid, never do)
**Price manipulation** — Def: activity creating false impressions of supply, demand or price. The app's role is defensive. Use: integrity flags downgrade or block entries. Calc: partly (heuristics). Src: [wiki-spoof], [wiki-wash], [sec-pnd]
**Spoofing** — Def: orders placed with the intent to cancel before execution; illegal under Dodd-Frank. Use: ignore walls that appear and vanish; don't count them as liquidity. Calc: yes as a heuristic from consecutive Kraken Depth snapshots: a large wall that is gone on the next snapshot before price reaches it. No attribution. Src: [wiki-spoof]
**Layering** — Def: multiple decoy orders on one side to help a real order on the other. Use: treat book imbalance as unreliable. Calc: partly. Src: [wiki-spoof]
**Wash trading** — Def: trading with yourself to fake volume; illegal under the CEA. Use: exclude volume spikes without price impact from RVOL signals. Calc: partly. Src: [wiki-wash]
**Pump and dump** — Def: hype a thin asset, then sell into the buying. Use: don't chase surges on RVOL above 10 with no depth; blacklist for N hours. Calc: partly. Src: [sec-pnd]

## 7. Orders & execution
**Market order** — immediate, price uncertain; for emergency exits. Src: [investor-orders]
**Limit order** — price controlled, may not fill; for retests and Kalshi entries. Src: [investor-orders]
**Stop order** — becomes a market order at the stop; can slip. Src: [investor-stop]
**Stop-limit order** — becomes a limit order; may not fill on gaps. Src: [investor-stop]
**Trailing stop** — moves only in your favour. Use: trail 3·ATR after +1R. Src: [investor-stop]
**OCO** — two linked orders; one fill cancels the other. Src: [forex-oco]
**Bracket order** — an entry with a TP limit and an SL stop attached. Use: every automated entry is a bracket. Src: [ib-bracket]
**Take-profit / stop-loss** — the exit legs of a bracket. Use: TP at 2R or the call wall; SL at 1.5–2·ATR or beyond the swing. Src: [ib-bracket], [wiki-atr]
**Maker/taker fees** — Def: makers add liquidity, takers remove it. Kraken ranges from −0.02% to 0.80% by 30-day volume; Kalshi charges ⌈0.07·C·P·(1−P)⌉, peaking at 50¢. Use: include fees in every expectancy. Src: [kraken-fees], [kalshi-fees]

## 8. Risk & sizing
**Risk/reward and R multiple** — R = (entry − stop)·size; result in R = PnL/R. Use: take only setups of 2R or more. Src: [backtrex]
**Position sizing** — size = equity·risk%/(k·ATR). Src: [wiki-atr]
**Kelly criterion** — f* = p − q/b; use ½ or ¼ Kelly because edge estimates are noisy. Use: for Kalshi YES at P, b = (1−P)/P; bet at most ¼·f*. Src: [wiki-kelly]
**Drawdown** — the peak-to-trough decline in equity. Use: halve size at 10% and halt at 20%. Src: [backtrex]

## 9. Performance & testing
**Backtest** — replaying history with fixed rules, including costs; cannot prove the future. Src: [vontobel], [kraken-hist]
**Overfitting** — tuning to noise; a Sharpe above 3 is a red flag. Src: [vontobel], [oncourse]
**Out-of-sample / walk-forward** — test on unseen rolling windows. Src: [oncourse], [lux-knn]
**Look-ahead and survivorship bias** — using information not available at the time, or only surviving assets. Use: closed bars only, confirmed pivots only, include delisted and resolved markets. Src: [oncourse], [vontobel]
**Expectancy / win rate** — W·avgW − L·avgL; 40% at 3R beats 70% at 0.3R. Src: [backtrex]
**Profit factor** — gross profit ÷ |gross loss|; above 1 is profitable. Src: [backtrex]
**Sharpe ratio** — mean return ÷ standard deviation, annualized. Src: [backtrex], [vontobel]

## 10. Prediction markets
**Binary contract** — pays $1 if the event happens, $0 if not; YES and NO are two sides of one contract. Src: [kalshi-ob], [poly101]
**Implied probability** — the contract price read as a probability (YES at $0.65 ≈ 65%). Src: [poly101], [kalshi-ob]
**Edge / EV** — edge = p_model − price; net EV = edge − fee − spread. Use: trade only when net EV ≥ 3–5¢. Src: [nexus-ev], [kalshi-fees]
**Resolution / settlement** — how outcomes are determined; Kalshi rules name the data source; Polymarket uses the UMA oracle. Use: avoid ambiguous markets. Src: [kalshi-settle], [poly101], [poly-uma]
**Kalshi fee** — ⌈0.07·C·P·(1−P)⌉, highest at 50¢. Src: [kalshi-fees]
**Calibration** — 70% forecasts should resolve YES about 70% of the time; shrink Kelly when calibration is poor. Src: [nexus-ev]

## Signals the app could compute today
| Signal | Formula | Data |
|---|---|---|
| Flow imbalance F | (Σbuy − Σsell)/(Σbuy + Σsell) notional per bar | Kraken Trades |
| CVD | Δ = buyVol − sellVol; CVD = Σ from the anchor | Kraken Trades |
| CVD divergence | price HH while CVD LH (or the inverse) | Kraken Trades + OHLC |
| Large-print share | share of notional from trades > p95 size | Kraken Trades |
| RVOL | vol_t / SMA_50(vol), or the same hour-of-day average | Kraken OHLC |
| VWAP distance | (close − VWAP)/ATR, session from 00:00 UTC | Kraken |
| RSI | 100 − 100/(1 + RMA14(gain)/RMA14(loss)) | Kraken OHLC |
| EMA/SMA trend | EMA20 > EMA50 and close > SMA200 | Kraken OHLC |
| MACD | EMA12 − EMA26; hist = MACD − EMA9(MACD) | Kraken OHLC |
| ATR / size | ATR = RMA14(TR); size = equity·r/(k·ATR) | Kraken OHLC |
| Bollinger z / squeeze | z = (C − SMA20)/σ20; squeeze if width < 20th percentile of 120 bars | Kraken OHLC |
| Swing pivots | confirmed at t+n; HH/HL labels | Kraken OHLC |
| Breakout + retest | C > swing high and RVOL > 2; later low ≤ level + 0.25 ATR and close > level | Kraken OHLC |
| Volume profile POC | bin trades by price (ATR/10); POC = argmax; VA = 70% | Kraken Trades |
| Realized-vol regime | std(log returns, 24h)·√(365·24); high if > 80th percentile of 90d | Kraken OHLC |
| Historical analogue | kNN on z-scored last-48 returns; P_up = share of neighbours with a positive forward return | Kraken OHLC |
| Spread & depth | ask − bid; depth within ±1%; walk-the-book impact | Kraken Depth, Kalshi |
| Funding crowding | 30d z-score of funding; crowded long if z > 2 and ΔOI > 0 | Kraken Futures, Deribit, Kalshi |
| OI/price quadrant | sign(Δprice)·sign(ΔOI) → new longs / short cover / new shorts / long liquidation | Kraken Futures, Deribit |
| Basis | (perpMark − spot)/spot | Kraken Futures + spot |
| Liquidation-cascade proxy | ΔOI_15m < −5% and |ret_15m| > 3·ATR and spread > 3× median | Kraken Futures + spot |
| BTC/ETH GEX (approx.) | Σ OI·Γ·S²·0.01·sign (−1 calls, +1 puts; an assumed convention) | Deribit |
| Gamma flip | S* where ΣGEX(S*) = 0 over a price grid | Deribit |
| Max pain | argmin_S Σ[OI_call·max(S−K,0) + OI_put·max(K−S,0)] | Deribit |
| Put/call ratio | Σput/Σcall volume or OI, 7d MA | Deribit |
| IV − RV | ATM mark_iv(7d) − σ_rv(7d) | Deribit + Kraken |
| COT crowding | (netMM − min3y)/(max3y − min3y) | CFTC weekly |
| Kalshi implied prob | YES ask = 1 − best NO bid | Kalshi orderbook |
| Kalshi net edge | p_model − YES ask − 0.07·P(1−P) − slippage | Kalshi |
| Kelly (binary) | b = (1−P)/P; f* = p − (1−p)/b; size = min(¼f*, cap) | model + Kalshi |
| Wash/pump guard | block if RVOL > 10 and |Δp| < 0.2 ATR, or Δp > 5 ATR with thin depth | Kraken |
| CME gap | unfilled range between the prior close and the next open, only before 2026-05-29 | free public CME BTC daily candles |
| Liquidation cluster projection | long and short bands at 5x, 10x, 25x, 50x and 100x, scaled by open interest and funding | Kraken Futures; Coinglass heatmap when that key is configured |
| Spoof-wall guard | a level above 5× median size that is gone on the next snapshot before price reaches it | consecutive Kraken Depth snapshots |
| Risk metrics | expectancy, PF = Σwins/|Σlosses|, MDD | app trade log |

Not computable from free data: long/short ratio; true signed dealer positioning; index, gold and oil options greeks, IV and GEX; a liquidation-volume tape; BigShort FastFlow/MomoFlow; manipulation attribution; on-chain capitulation metrics.

## 11. Career tracks
**Expert track** — Def: the Think Tank side's depth-of-analysis path. Progression is depth of expertise, not people management, and the analyst stays in the analysis work. Use: a Think Tank analyst advances by going deeper in the analysis, and the next title does not turn the job into people management.
**Senior Technical Analyst** — Def: the current expert-track title (full title: Senior Technical Analysis Advisor & Chief of Staff Liaison). The external review title is Senior Technical Advisor. The in-app reviewer is Senior Technical Analyst 1. Use: the trade promotion benchmark stays on this career step and is separate from the persona evidence chart.
**Intern (Think Tank)** — Def: the first Think Tank role: market data ingestion and feed integrity. The Intern pulls the Kraken top 20 and the Robinhood top 10 stocks and ETFs in parallel, checks each feed is present and recent, withholds a stale 4h base, flags a stale quote or secondary bar, and hands the rest to the Researcher. Reports to the Chief of Staff. Use: a weekend stock quote is flagged, so the spread gate fails closed and no stock setup is named. Calc: yes. The freshness limits are fixed rules; the Intern forms no trade idea and never places, approves or cancels an order. Not the same thing as the intern rank on a TEMP's career ladder.
**Senior Technical Analyst 1** — Def: the in-app senior review after the Chief of Staff pass. Improvements go to the Senior Technical Advisor only. A stalled review is forced to a verdict and does not hold the offering or the bell. Use: the analyst reviews inside the scan window and does not send improvements straight to the Chief of Staff.
**Senior Technical Advisor** — Def: the external executive review. It lands after the bell and does not gate the offering or the presentation. Improvements go back to the Chief of Staff only. An empty note deletes the advisor copy. Use: the advisor oversees through a senior technical analyst's lens and does not place an order.
**Lead Technical Analyst** — Def: the next expert-track step after Senior Technical Analyst, and the promotion target, chosen to leave room for improvement. Use: the Senior Technical Analyst is working toward Lead Technical Analyst, and the promotion benchmark is the bar for this step.
**Principal Technical Analyst** — Def: the senior expert-track title after Lead Technical Analyst. Use: after Lead Technical Analyst, the next expert-track title is Principal Technical Analyst.
**Distinguished** — Def: the deep expert path after Principal Technical Analyst. Use: after Principal Technical Analyst, the analyst stays in the analysis work as Distinguished.
**Management track** — Def: the corporate side's path for leading people and teams. Progression is leadership of people and teams: Lead, then Head of Technical Analysis / Director. On the trading floor the line is Lead / Head of Desk, then Principal Trader / PM, then Partner. Use: a corporate step moves from Lead to Head of Technical Analysis / Director, and a trading-floor step moves from Lead / Head of Desk to Principal Trader / PM and then to Partner.
**Head of Technical Analysis / Director** — Def: the management-track title after Lead on the corporate side. Use: a Lead on the corporate side is promoted to Head of Technical Analysis / Director.
**Lead / Head of Desk** — Def: the trading-floor management title before Principal Trader / PM. Use: on the trading floor, Lead / Head of Desk is the step before Principal Trader / PM.
**Principal Trader / PM** — Def: the trading-floor management title after Lead / Head of Desk and before Partner. Use: Lead / Head of Desk advances to Principal Trader / PM, and the title after that is Partner.
**Partner** — Def: the trading-floor management title after Principal Trader / PM. Use: Principal Trader / PM is promoted to Partner.
**Where each applies** — Def: the Think Tank side (the group of agents) uses the expert track titles, so progression stays on the analysis side. The corporate side uses the management track titles. Both hierarchies stay relevant and separate, and they are not mixed. Use: an agent's title comes from the expert track, and a corporate or trading-floor leadership title comes from the management track.
**Promotion benchmark** — Def: the bar for the Lead step. The clock started 2026-12-02. Every 30-day period, positive trades must be at least 5% more than negative trades (positive count >= negative count x 1.05). Each month stands alone and resets, and the result is non-accruing. The review looks across 6 to 12 months, and a missed month does not automatically fail. Weekly, monthly, and annual counts are shown together. Meeting the benchmark promotes to Lead Technical Analyst. Use: one 30-day period with 100 negative trades needs at least 105 positive trades, and the next period starts both counts again.

## Source index
[bs-flow] https://help.bigshort.com/docs/indicators/core-flow/fastflow-momoflow · [bs-gamma] https://help.bigshort.com/docs/indicators/greeks/gamma-dealer-hedging · [cboe-gamma] https://cdn.cboe.com/resources/education/research_publications/gammasqueezes.pdf · [kalshi-fund] https://help.kalshi.com/en/articles/15357613-how-funding-works · [kalshi-perp] https://help.kalshi.com/en/articles/14679970-what-are-perpetual-futures · [kalshi-ob] https://docs.kalshi.com/getting_started/orderbook_responses · [kalshi-settle] https://docs.kalshi.com/getting_started/market_settlement · [kalshi-margin-ob] https://docs.kalshi.com/margin-rest/market/get-market-orderbook.md · [kalshi-fees] https://allium.so/blog/kalshi-fees-why-the-cost-peaks-near-50-cents/ · [allium-fund] https://docs.allium.so/historical-data/perpetuals/kalshi/funding-rates · [defirate] https://defirate.com/perps/ · [poly101] https://docs.polymarket.com/polymarket-101 · [poly-uma] https://docs.polymarket.com/developers/resolution/UMA · [nexus-ev] https://nexusfi.com/a/prediction-markets/value-betting-prediction-markets · [kraken-trades] https://docs.kraken.com/api-reference/market-data/get-recent-trades.md · [kraken-hist] https://docs.kraken.com/exchange/guides/general/historical-data · [kraken-fut-tick] https://docs.kraken.com/api/docs/futures-api/trading/get-tickers · [kraken-fees] https://support.kraken.com/articles/201893638-How-trading-fees-work-on-Kraken · [deribit-bs] https://docs.deribit.com/api-reference/market-data/public-get_book_summary_by_currency · [deribit-tick] https://docs.deribit.com/api-reference/market-data/public-ticker · [cftc-cot] https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm · [cme-cot] https://www.cmegroup.com/education/featured-reports/commitments-of-traders-report-update.html · [cme-oi] https://www.cmegroup.com/education/courses/introduction-to-futures/open-interest.html · [cme-contango] https://www.cmegroup.com/education/courses/introduction-to-precious-metals/what-is-contango-and-backwardation.html · [sharpe-basis] https://www.sharpe.ai/futures/basis · [sec-pnd] https://www.sec.gov/files/investor/alerts/ia_pumpanddump.htm · [investor-orders] https://www.investor.gov/introduction-investing/investing-basics/how-stock-markets-work/types-orders · [investor-stop] https://www.investor.gov/additional-resources/news-alerts/alerts-bulletins/investor-bulletin-stop-stop-limit-trailing-stop · [wiki-spoof] https://en.wikipedia.org/wiki/Spoofing_(finance) · [wiki-wash] https://en.wikipedia.org/wiki/Wash_trade · [wiki-ss] https://en.wikipedia.org/wiki/Short_squeeze · [wiki-ls] https://en.wikipedia.org/wiki/Long_squeeze · [wiki-vwap] https://en.wikipedia.org/wiki/Volume-weighted_average_price · [wiki-atr] https://en.wikipedia.org/wiki/Average_true_range · [wiki-macd] https://en.wikipedia.org/wiki/MACD · [wiki-kelly] https://en.wikipedia.org/wiki/Kelly_criterion · [fid-rsi] https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/rsi · [fid-bb] https://www.fidelity.com/learning-center/trading-investing/technical-analysis/technical-indicator-guide/bollinger-bands · [brit-ma] https://britannica.com/money/simple-vs-exponential-moving-averages · [sc-rvol] https://chartschool.stockcharts.com/table-of-contents/technical-indicators-and-overlays/technical-indicators/relative-volume-rvol · [schwab-greeks] https://www.schwab.com/options/options-greeks · [nasdaq-iv] https://www.nasdaq.com/articles/implied-volatility-101-2016-08-31 · [nasdaq-mr] https://www.nasdaq.com/articles/mean-reversion:-definition-strategies-and-indicators · [aaii-pcr] https://www.aaii.com/journal/article/295384-the-put-call-ratio-viewing-market-sentiment-through-options-activity · [oa-maxpain] https://optionalpha.com/learn/max-pain-options · [lux-cvd] https://www.luxalgo.com/library/concept/cumulative-volume-delta/ · [lux-knn] https://www.luxalgo.com/library/concept/knn-analog-forecasting/ · [lux-swing] https://www.luxalgo.com/library/concept/swing-structure-grammar/ · [crosstrade-vp] https://crosstrade.io/learn/technical-indicators/volume-profile · [coinglass-ls] https://www.coinglass.com/learn/what-is-the-bitcoin-long-short-ratio-and-crypto-futures-longs-vs-shorts · [btc-liq] https://news.bitcoin.com/learning-insights/crypto-liquidation-cascades-explained/ · [orderly-mark] https://orderly.network/docs/introduction/trade-on-orderly/perpetual-futures/mark-price-index-price-and-last-price · [orderly-iso] https://orderly.network/docs/introduction/trade-on-orderly/perpetual-futures/isolated-margin · [capital-br] https://capital.com/how-to-trade-the-break-retest · [binance-sr] https://support.binance.us/en/articles/9843935-the-basics-of-support-and-resistance-explained · [bit-cap] https://www.bit.com/insights/knowledge-hub/capitulation · [wsm-volclust] https://www.wallstreetmojo.com/volatility-clustering/ · [backtrex] https://backtrex.com/en/blog/backtest-metrics-expectancy-profit-factor · [vontobel] https://am.vontobel.com/insights/backtesting-gone-wrong · [oncourse] https://getoncourse.ai/revision/cfa/portfolio-construction-level-ii/backtesting-and-simulation/survivorship-bias-look-ahead-bias-and-data-snooping/ · [pepper-slip] https://pepperstone.com/en/education/guide-to-gapping-and-slippage/ · [ledger-depth] https://www.ledger.com/academy/glossary/liquidity-depth · [forex-oco] https://www.forex.com/en-us/glossary/one-cancels-the-other-order-oco/ · [ib-bracket] https://www.interactivebrokers.com/docs/general/order-types/complex-orders/bracket-orders
