import { describe, expect, it } from "vitest";

import { EMPTY_SIGNAL, parseSignalAlert, signalDetailsText, signalParseVerdict } from "@/domain/signal-parse";

const NOW = Date.parse("2026-12-14T10:00:30Z");

describe("TradingView alert parser", () => {
  it("reads symbol, exchange, side, timeframe and prices from a JSON alert", () => {
    const p = parseSignalAlert(
      JSON.stringify({ ticker: "KRAKEN:ETHUSD", action: "sell", interval: "4h", price: 3200.25, sl: "3300", tp: 3000, contracts: "0.5", timenow: "2026-12-14T10:00:00Z" }),
      "json",
    );
    expect(p).toMatchObject({ symbol: "ETHUSD", exchange: "KRAKEN", direction: "sell", timeframe: "4H", signalAt: "2026-12-14T10:00:00.000Z" });
    expect(p.fields).toMatchObject({ price: 3200.25, stop: 3300, take_profit: 3000, quantity: 0.5 });
  });

  it("reads TradingView's nested strategy fields", () => {
    const p = parseSignalAlert(JSON.stringify({ symbol: "AAPL", exchange: "NASDAQ", strategy: { order: { action: "buy", id: "Long Entry", price: 201.5 }, market_position: "long" } }), "json");
    expect(p).toMatchObject({ symbol: "AAPL", exchange: "NASDAQ", direction: "buy", eventType: "entry" });
    expect(p.fields["price"]).toBe(201.5);
  });

  it("names a take-profit or stop-loss event only when the alert says so", () => {
    expect(parseSignalAlert('{"ticker":"BTCUSD","action":"sell","comment":"TP1 hit"}', "json").eventType).toBe("take_profit");
    expect(parseSignalAlert('{"ticker":"BTCUSD","action":"sell","comment":"Stop loss hit"}', "json").eventType).toBe("stop_loss");
    expect(parseSignalAlert('{"ticker":"BTCUSD","action":"sell"}', "json").eventType).toBeNull();
  });

  it("reads a plain-text alert", () => {
    const p = parseSignalAlert("OptiTrade 2.0 TP-SL: LONG BINANCE:SOLUSDT.P @ 151.20 on 15m", "text");
    expect(p).toMatchObject({ symbol: "SOLUSDT.P", exchange: "BINANCE", direction: "long", timeframe: "15M" });
    expect(p.fields["price"]).toBe(151.2);
    expect(p.eventType).toBeNull();
  });

  it("does not take a strategy name for an instruction", () => {
    const p = parseSignalAlert("OptiTrade 2.0 Buy-Sell fired on BTCUSD", "text");
    expect(p.symbol).toBe("BTCUSD");
    expect(p.direction).toBeNull();
  });

  it("leaves a field null when the alert is ambiguous or silent", () => {
    expect(parseSignalAlert("buy or sell BTCUSD or ETHUSD", "text")).toMatchObject({ symbol: null, direction: null });
    expect(parseSignalAlert("something happened", "text")).toEqual(EMPTY_SIGNAL);
    expect(parseSignalAlert('{"ticker":"{{ticker}}","action":"{{strategy.order.action}}"}', "json")).toMatchObject({ symbol: null, direction: null });
    expect(parseSignalAlert("[1,2,3]", "json")).toEqual(EMPTY_SIGNAL);
  });

  it("never treats the bar time as the fire time", () => {
    const p = parseSignalAlert('{"ticker":"BTCUSD","action":"buy","time":"2026-12-14T06:00:00Z"}', "json");
    expect(p.signalAt).toBeNull();
    expect(p.fields["bar_time"]).toBe("2026-12-14T06:00:00.000Z");
    expect(signalParseVerdict(p, NOW)).toEqual({ status: "accepted", reason: "parsed" });
  });

  it("refuses non-positive and non-numeric prices", () => {
    const p = parseSignalAlert('{"ticker":"BTCUSD","action":"buy","price":"-5","sl":"abc","tp":0}', "json");
    expect(p.fields["price"]).toBeUndefined();
    expect(p.fields["stop"]).toBeUndefined();
    expect(p.fields["take_profit"]).toBeUndefined();
  });

  it("accepts only a symbol plus a side or event, and only when recent", () => {
    expect(signalParseVerdict({ ...EMPTY_SIGNAL, symbol: "BTCUSD" }, NOW).reason).toBe("fields_not_found");
    expect(signalParseVerdict({ ...EMPTY_SIGNAL, direction: "buy" }, NOW).reason).toBe("fields_not_found");
    expect(signalParseVerdict({ ...EMPTY_SIGNAL, symbol: "BTCUSD", eventType: "exit" }, NOW)).toEqual({ status: "accepted", reason: "parsed" });
    expect(signalParseVerdict({ ...EMPTY_SIGNAL, symbol: "BTCUSD", direction: "buy", signalAt: "2026-12-14T09:55:29Z" }, NOW).reason).toBe("stale");
    expect(signalParseVerdict({ ...EMPTY_SIGNAL, symbol: "BTCUSD", direction: "buy", signalAt: "2026-12-14T10:02:00Z" }, NOW).reason).toBe("future_dated");
  });

  it("the parsed result has no order, size-to-send or authority field", () => {
    const p = parseSignalAlert('{"ticker":"BTCUSD","action":"buy","price":1}', "json");
    expect(Object.keys(p).sort()).toEqual(["direction", "eventType", "exchange", "fields", "signalAt", "symbol", "timeframe"]);
  });

  it("shows only stated numbers as details", () => {
    expect(signalDetailsText({ price: 10, stop: 9, comment: "x" })).toBe("Price 10 · Stop 9");
    expect(signalDetailsText({ comment: "x" })).toBeNull();
    expect(signalDetailsText(null)).toBeNull();
  });
});
