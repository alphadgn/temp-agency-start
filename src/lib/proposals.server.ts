import { createHash, randomBytes } from "node:crypto";

import type { FinancialResultEvent, DeskRunEvent, ProposalLifecycleEvent, ProposalOutcome } from "@/domain/events";

/**
 * Server-only plumbing for proposals: the approval tokens, the email, and the
 * ledger row. None of this is reachable from the browser.
 *
 * The tokens are the only credential on the approve and reject routes, so
 * only their SHA-256 hashes are stored. The raw tokens exist in the email and
 * nowhere else — not in the database, not in a log, not in a response body.
 */

export const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export interface TokenPair {
  readonly approveToken: string;
  readonly rejectToken: string;
  readonly approveHash: string;
  readonly rejectHash: string;
}

/**
 * Two independent 32-byte tokens, so a leaked approve link cannot be used to
 * reject and a leaked reject link cannot be used to approve.
 */
export function mintTokens(): TokenPair {
  const approveToken = randomBytes(32).toString("base64url");
  const rejectToken = randomBytes(32).toString("base64url");
  return {
    approveToken,
    rejectToken,
    approveHash: sha256Hex(approveToken),
    rejectHash: sha256Hex(rejectToken),
  };
}

/* ------------------------------------------------------------- ledger rows */

export interface LedgerRowInput {
  readonly userId: string;
  readonly event: ProposalLifecycleEvent | FinancialResultEvent | DeskRunEvent;
}

export function ledgerRow(input: LedgerRowInput) {
  const { userId, event } = input;
  return {
    user_id: userId,
    temp_id: event.tempId,
    at: new Date(event.at).toISOString(),
    type: event.type,
    payload: JSON.parse(JSON.stringify(event)) as never,
  };
}

export function proposalEvent(args: {
  type: ProposalOutcome;
  at: number;
  tempId: number;
  proposalId: string | null;
  market: string;
  conditionId: string | null;
  outcome: "yes" | "no" | null;
  limitCents: number;
  shares: number;
  modelCents: number | null;
  venueCents: number | null;
  edgePoints: number | null;
  edgeFloorPoints: number | null;
  strategyId: string | null;
  ruleIndex: number | null;
  detail: string;
}): ProposalLifecycleEvent {
  return {
    id: `ev-${randomBytes(8).toString("hex")}`,
    at: args.at,
    tempId: args.tempId,
    type: args.type,
    proposalId: args.proposalId,
    market: args.market,
    conditionId: args.conditionId,
    outcome: args.outcome,
    limitCents: args.limitCents,
    shares: args.shares,
    maxLossCents: Math.round(args.shares * args.limitCents),
    modelCents: args.modelCents,
    venueCents: args.venueCents,
    edgePoints: args.edgePoints,
    edgeFloorPoints: args.edgeFloorPoints,
    strategyId: args.strategyId,
    ruleIndex: args.ruleIndex,
    detail: args.detail,
  };
}

/** A fill on the record. Money only — this never touches career or XP. */
export function financialResultRow(args: {
  userId: string;
  at: number;
  tempId: number;
  positionId: string;
  market: string;
  /** Null on spot. */
  outcome: "yes" | "no" | null;
  shares: number;
  costCents: number;
  markCents: number | null;
  settled?: boolean;
  simulated?: boolean;
  /** Which book. Paper and live are folded separately and never summed. */
  mode?: "paper" | "live";
  /** The fee actually charged. Never assumed to be nothing. */
  feeCents?: number;
}) {
  const event: FinancialResultEvent = {
    id: `ev-${randomBytes(8).toString("hex")}`,
    at: args.at,
    tempId: args.tempId,
    type: "financial_result",
    positionId: args.positionId,
    market: args.market,
    outcome: args.outcome,
    shares: args.shares,
    costCents: args.costCents,
    markCents: args.markCents,
    settled: args.settled ?? false,
    simulated: args.simulated ?? args.mode === "paper",
    mode: args.mode ?? (args.simulated ? "paper" : "live"),
    feeCents: args.feeCents ?? 0,
  };

  return ledgerRow({ userId: args.userId, event });
}

/* -------------------------------------------------------------------- mail */

export interface ProposalEmailInput {
  readonly question: string;
  readonly expiresIso: string | null;
  /** Null on spot. */
  readonly outcome: "yes" | "no" | null;
  readonly limitCents: number;
  /** Shares on a prediction market; units of the base asset on spot. */
  readonly shares: number;
  /** What one unit is, when it is not a prediction share. e.g. `XBT/USD`. */
  readonly unitLabel?: string;
  readonly modelCents: number | null;
  readonly venueCents: number | null;
  readonly edgePoints: number | null;
  readonly floorPoints: number;
  readonly floorBound: string;
  readonly strategyName: string;
  readonly ruleNumber: number;
  readonly tempId: number;
  readonly rationale: string;
  readonly approveUrl: string;
  readonly rejectUrl: string;
  readonly deadlineUtc: string;
}

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

function cents(value: number | null): string {
  return value === null ? "unpriced" : `${value.toFixed(1)}c`;
}

export function buildProposalEmail(p: ProposalEmailInput): {
  subject: string;
  text: string;
  html: string;
} {
  const maxLoss = money(p.shares * p.limitCents);
  const side = p.outcome === null ? `BUY ${p.unitLabel ?? "SPOT"}` : `BUY ${p.outcome.toUpperCase()}`;
  const subject = `${side} ${p.shares} @ ${p.limitCents.toFixed(1)}c — ${p.question.slice(0, 80)}`;

  const lines = [
    p.question,
    p.expiresIso ? `Market expires ${p.expiresIso}` : "Market expiry not stated by the venue",
    "",
    `${side} ${p.shares} shares at a limit of ${p.limitCents.toFixed(1)}c.`,
    `The most this can lose is ${maxLoss} — shares times limit. There is no leverage, so that is the whole risk.`,
    "",
    `Model ${cents(p.modelCents)} against a venue price of ${cents(p.venueCents)}.`,
    `Edge ${p.edgePoints === null ? "unpriced" : `${p.edgePoints.toFixed(1)}pt`}, over a floor of ${p.floorPoints.toFixed(1)}pt (${p.floorBound} bound).`,
    "",
    `Strategy: ${p.strategyName}, rule ${p.ruleNumber}.`,
    `Proposed by TEMP ${String(p.tempId).padStart(4, "0")}.`,
    `Rationale: ${p.rationale}`,
    "",
    `APPROVE: ${p.approveUrl}`,
    `REJECT:  ${p.rejectUrl}`,
    "",
    `Each link expires ${p.deadlineUtc} — 24 hours from now — and can be used once.`,
    "APPROVE opens a page that re-prices the market and shows these terms again. Nothing is sent to the venue until you press the button on that page — link scanners open URLs before you do, so opening the link alone buys nothing. REJECT is one click and final.",
  ];

  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

  const html = `<!doctype html><html><body style="margin:0;background:#ffffff;font-family:Helvetica,Arial,sans-serif;color:#222834">
<div style="max-width:600px;margin:0 auto;padding:24px;border:2px solid #222834">
<div style="font-size:11px;letter-spacing:2px;text-transform:uppercase">TEMP Agency — proposal awaiting your decision</div>
<h1 style="font-size:18px;margin:16px 0 4px 0">${esc(p.question)}</h1>
<div style="font-family:monospace;font-size:12px;color:#5d6470">${esc(p.expiresIso ? `market expires ${p.expiresIso}` : "market expiry not stated by the venue")}</div>
<p style="font-family:monospace;font-size:14px;margin:16px 0 4px 0"><strong>${side} ${p.shares} @ ${p.limitCents.toFixed(1)}c</strong></p>
<p style="font-family:monospace;font-size:13px;margin:0">The most it can lose is <strong>${maxLoss}</strong> — shares times limit, which is the whole risk.</p>
<table style="font-family:monospace;font-size:12px;margin:16px 0;border-collapse:collapse">
<tr><td style="padding:2px 12px 2px 0;color:#5d6470">Model</td><td>${cents(p.modelCents)}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#5d6470">Venue</td><td>${cents(p.venueCents)}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#5d6470">Edge</td><td>${p.edgePoints === null ? "unpriced" : `${p.edgePoints.toFixed(1)}pt`}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#5d6470">Floor cleared</td><td>${p.floorPoints.toFixed(1)}pt (${esc(p.floorBound)} bound)</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#5d6470">Strategy</td><td>${esc(p.strategyName)}, rule ${p.ruleNumber}</td></tr>
<tr><td style="padding:2px 12px 2px 0;color:#5d6470">Proposed by</td><td>TEMP ${String(p.tempId).padStart(4, "0")}</td></tr>
</table>
<p style="font-size:13px;margin:0 0 16px 0">${esc(p.rationale)}</p>
<p style="margin:0 0 12px 0">
<a href="${esc(p.approveUrl)}" style="display:inline-block;background:#b5e425;color:#222834;border:2px solid #222834;padding:12px 20px;text-decoration:none;font-weight:bold">APPROVE</a>
<a href="${esc(p.rejectUrl)}" style="display:inline-block;background:#ffffff;color:#222834;border:2px solid #222834;padding:12px 20px;text-decoration:none;font-weight:bold;margin-left:8px">REJECT</a>
</p>
<p style="font-family:monospace;font-size:11px;color:#5d6470;word-break:break-all;margin:0">APPROVE: ${esc(p.approveUrl)}<br/>REJECT: ${esc(p.rejectUrl)}</p>
<p style="font-family:monospace;font-size:11px;color:#5d6470">Each link expires ${esc(p.deadlineUtc)} — 24 hours from now — and can be used once. APPROVE re-prices and shows these terms again; nothing is sent to the venue until you press the button on that page. REJECT is one click and final.</p>
</div></body></html>`;

  return { subject, text: lines.join("\n"), html };
}

/**
 * Resend. The key is the holder's own secret. When it is missing the desk run
 * fails loudly rather than creating proposals nobody is told about.
 */
export async function sendProposalEmail(args: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const key = process.env["RESEND_API_KEY"];
  if (!key) throw new Error("Resend is not configured");
  const from = process.env["RESEND_FROM"] ?? "TEMP Agency <onboarding@resend.dev>";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [args.to], subject: args.subject, text: args.text, html: args.html }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Resend refused the send: ${res.status} ${detail.slice(0, 200)}`);
  }
}
