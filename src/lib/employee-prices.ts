import { useEffect, useMemo, useState } from "react";
import type { OpenPositionView } from "./positions.functions";
import { applyEmployeePrices, krakenStreamPair } from "@/domain/employee-prices";

/** Kraken public bid stream: no accounts, credentials, orders or private positions are sent. */
export function useEmployeePrices(rows: readonly OpenPositionView[]) {
  const key = [...new Set(rows.filter((p) => p.venue === "kraken" && p.mode === "live" && p.status === "open").map((p) => krakenStreamPair(p.pair)).filter((s): s is string => s !== null))].sort().join(",");
  const [bids, setBids] = useState(new Map<string, number>());
  const [status, setStatus] = useState("Price marks refresh every 15 seconds");
  useEffect(() => {
    setBids(new Map());
    if (!key) { setStatus("Price marks refresh every 15 seconds; no supported open Kraken pair to stream"); return; }
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let delay = 1000;
    let lastMessage = Date.now();
    const symbols = key.split(",");
    const connect = () => {
      if (disposed) return;
      setStatus("Connecting Kraken live prices; periodic refresh active");
      socket = new WebSocket("wss://ws.kraken.com/v2");
      socket.onopen = () => {
        lastMessage = Date.now();
        socket?.send(JSON.stringify({ method: "subscribe", params: { channel: "ticker", symbol: symbols, event_trigger: "bbo", snapshot: true } }));
      };
      socket.onmessage = (event) => {
        if (disposed) return;
        lastMessage = Date.now();
        let msg: unknown;
        try { msg = JSON.parse(String(event.data)); } catch { return; }
        if (!msg || typeof msg !== "object") return;
        const m = msg as Record<string, unknown>;
        if (m["success"] === false) { setStatus("Some Kraken pairs cannot stream; periodic refresh active"); return; }
        if (m["channel"] !== "ticker" || !Array.isArray(m["data"])) return;
        const updates = new Map<string, number>();
        for (const value of m["data"]) {
          if (!value || typeof value !== "object") continue;
          const row = value as Record<string, unknown>;
          if (typeof row["symbol"] === "string" && symbols.includes(row["symbol"]) && typeof row["bid"] === "number" && row["bid"] > 0 && Number.isFinite(row["bid"])) updates.set(row["symbol"], row["bid"]);
        }
        if (updates.size) {
          delay = 1000;
          setStatus("Kraken bid prices streaming live; other marks refresh every 15 seconds");
          setBids((old) => new Map([...old, ...updates]));
        }
      };
      socket.onerror = () => { if (!disposed) setStatus("Kraken price stream interrupted; periodic refresh active"); };
      socket.onclose = () => {
        if (disposed) return;
        setBids(new Map());
        setStatus("Kraken price stream reconnecting; periodic refresh active");
        retry = setTimeout(connect, delay);
        delay = Math.min(delay * 2, 30_000);
      };
    };
    connect();
    const heartbeat = setInterval(() => { if (Date.now() - lastMessage > 30_000) socket?.close(); }, 10_000);
    const online = () => { if (socket?.readyState === WebSocket.OPEN) socket.close(); };
    window.addEventListener("online", online);
    return () => { disposed = true; clearTimeout(retry); clearInterval(heartbeat); socket?.close(); window.removeEventListener("online", online); };
  }, [key]);
  return { rows: useMemo(() => applyEmployeePrices(rows, bids), [rows, bids]), status };
}