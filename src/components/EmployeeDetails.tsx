import { Link } from "@tanstack/react-router";
import { VenueChip } from "./VenueSurface";
import { DESK_TITLE, RANK_TITLE } from "@/domain/events";
import { money, signedMoney, type AgentCard } from "@/domain/agent-card";
import type { EmployeeTrade } from "@/domain/employee-trades";
import { formatQty } from "@/domain/live-marks";
import type { AgentCommissionRow } from "@/lib/agent-registry.server";

export type EmployeeCard = Omit<AgentCard, "active" | "history"> & { active: EmployeeTrade[]; history: EmployeeTrade[] };
const price = (v: number | null | undefined) => v === null || v === undefined ? "Not recorded" : `$${v.toLocaleString("en-US", { maximumFractionDigits: 8 })}`;
const time = (v: string | null | undefined) => v ? `${new Date(v).toISOString().replace("T", " ").slice(0, 19)} UTC` : "Not recorded";

function TradePrintout({ trade, closed }: { trade: EmployeeTrade; closed: boolean }) {
  const p = trade.position;
  const mark = trade.lastPrice;
  const basis = trade.entryPrice !== null ? trade.entryPrice * trade.size : null;
  const pct = basis !== null && basis > 0 && trade.pnlUsd !== null ? `${(trade.pnlUsd / basis * 100).toFixed(2)}%` : "Not available";
  const fields = [
    ["Asset / market", `${trade.asset} · ${trade.pair}`], ["Side", trade.side === "long" ? "Buy / long" : trade.side],
    ["Entry price", price(trade.entryPrice)], [closed ? "Exit / settlement price" : "Current mark", price(mark)],
    ["Stop", price(p?.stop)], ["Target", price(p?.target)],
    [closed ? "Opened quantity" : "Held quantity", formatQty(trade.size, trade.lotDecimals)],
    ["Originally opened", p ? formatQty(p.openedQty, trade.lotDecimals) : "Not recorded"],
    [closed ? "Realised P&L" : "Open P&L (estimated exit fee)", signedMoney(trade.pnlUsd)],
    ["P&L / cost", pct],
    ["Protection", closed ? "Closed" : p?.protectiveOrder ? "Native stop recorded at exchange" : p ? "No native stop recorded; see exit status" : "Not recorded"],
    ["Opened", time(p?.openedAt)], ["Closed", time(p?.closedAt)], ["Position ID", trade.id],
  ];
  return <article className="min-w-0 border-2 border-line bg-paper p-3">
    <div className="flex flex-wrap items-center gap-2"><VenueChip venue={trade.venue} /><strong className="break-all">{trade.pair}</strong><span className="stencil">LIVE · real funds · {closed ? "Closed" : "Open"}</span></div>
    {!trade.venue && <p className="text-xs text-ink-muted">Exchange not recorded</p>}
    <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-2">{fields.map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-ink-muted">{label}</dt><dd className="break-words font-mono">{value}</dd></div>)}</dl>
    {p?.note && <p className="mt-2 break-words text-xs">{p.note}</p>}
    {trade.live?.protectionError && <p role="alert" className="mt-2 text-xs text-tie">{trade.live.protectionError}</p>}
    {trade.live?.exitError && <p role="alert" className="mt-2 text-xs text-tie">{trade.live.exitError}</p>}
  </article>;
}

export function EmployeeDetails({ card, agent, authorityError, onClose }: { card: EmployeeCard; agent?: AgentCommissionRow | undefined; authorityError: boolean; onClose: () => void }) {
  return <section id="employee-details" aria-label={`Full details for TEMP #${card.tempId}`} className="mt-4 border-2 border-line bg-paper p-4 text-ink">
    <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl">TEMP #{card.tempId} · Employee printout</h2><button type="button" onClick={onClose} className="stencil border-2 border-line px-3 py-2">Close details</button></div>
    <p className="mt-2 font-mono text-xs">{RANK_TITLE[card.rank]} · {card.desk ? DESK_TITLE[card.desk] : "Not posted"} · {card.onDuty ? "Punched in" : "Off duty"}</p>
    <p className="mt-2 text-sm">{authorityError ? "Trading commission could not be read." : agent ? `Agent ${agent.agentId}${agent.name ? ` · ${agent.name}` : ""} · ${agent.status ?? "Not activated"} · ${agent.commissioned && agent.status === "active" ? "Owner commission recorded" : "Zero agent trading authority: not actively commissioned"}` : "No registered agent commission recorded."}</p>
    <p className="mt-1 text-xs text-ink-muted">An agent has zero trading authority unless commissioned by the owner in Trading Configuration. Commission never bypasses the Risk Supervisor or live activation checks.</p>
    <div className="mt-2 flex flex-wrap gap-4 text-xs"><Link to="/live-trading" className="underline">Trading Configuration</Link><Link to="/temps/$id" params={{ id: String(card.tempId) }} className="underline">Full personnel file</Link></div>
    <dl className="mt-4 grid grid-cols-2 gap-3 font-mono text-xs sm:grid-cols-4">{[["Per order", card.limits?.perOrderUsd], ["Open ceiling", card.limits?.ceilingUsd], ["Used today", card.limits?.usedUsd], ["Room left", card.limits?.roomLeftUsd]].map(([label, value]) => <div key={String(label)}><dt className="text-ink-muted">{label}</dt><dd>{typeof value === "number" ? money(value) : "No armed limit"}</dd></div>)}</dl>
    <h3 className="mt-5">Active trades ({card.active.length})</h3>
    <div className="mt-2 grid gap-3">{card.active.map((t) => <TradePrintout key={t.id} trade={t} closed={false} />)}{!card.active.length && <p className="text-sm">No open live trade.</p>}</div>
    <h3 className="mt-5">Trade history ({card.history.length})</h3>
    <div className="mt-2 max-h-[65vh] space-y-3 overflow-y-auto">{card.history.map((t) => <TradePrintout key={t.id} trade={t} closed />)}{!card.history.length && <p className="text-sm">Nothing closed yet.</p>}</div>
  </section>;
}