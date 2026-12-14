/**
 * OptiTrade AI / TradingView alert intake. Pure rules, no I/O.
 * Intake stores what arrived and decides one status. It never builds an
 * order, a proposal or a paper trade, and it never guesses a field the alert
 * did not carry: `signal-parse.ts` copies out only what the message states,
 * and an alert it cannot read is quarantined with its original text kept.
 */

export const SIGNAL_PROVIDER_LABEL = "OptiTrade AI, TradingView";
export const SIGNAL_WEBHOOK_PATH = "/api/public/tradingview";
export const SIGNAL_WEBHOOK_ORIGIN = "https://tempagency.wtf";
export const SIGNAL_MAX_BODY_BYTES = 16 * 1024;
/** Alerts kept per address per minute; the rest are logged as rejected. Approximate under bursts. */
export const SIGNAL_RATE_PER_MINUTE = 60;
/** Past this many requests in a minute nothing more is written, so a flood cannot fill the log. */
export const SIGNAL_LOG_CEILING_PER_MINUTE = 180;
export const SIGNAL_UNAUTHORIZED_LOG_PER_MINUTE = 30;
/** An alert whose own fire time is older than this on arrival is quarantined as stale. */
export const SIGNAL_STALE_MS = 5 * 60_000;

export type SignalEventStatus = "accepted" | "rejected" | "quarantined" | "duplicate";
export const SIGNAL_EVENT_STATUSES: readonly SignalEventStatus[] = ["accepted", "rejected", "quarantined", "duplicate"];

export type SignalReason =
  | "unauthorized"
  | "too_large"
  | "empty_body"
  | "unsupported_content_type"
  | "source_disabled"
  | "rate_limited"
  | "malformed_json"
  | "duplicate"
  | "format_unconfirmed"
  | "parsed"
  | "fields_not_found"
  | "stale"
  | "future_dated";

export const SIGNAL_REASON_TEXT: Record<SignalReason, string> = {
  unauthorized: "The address was unknown or revoked.",
  too_large: "The message was larger than 16 KB.",
  empty_body: "The message was empty.",
  unsupported_content_type: "The message was neither JSON nor plain text.",
  source_disabled: "This strategy is switched off.",
  rate_limited: "More than 60 alerts arrived on this address in one minute.",
  malformed_json: "Sent as JSON but could not be read as JSON. Kept as text for review.",
  duplicate: "The same message already arrived on this address in the same minute.",
  format_unconfirmed: "Kept for review. Received before alerts were read for their fields.",
  parsed: "Read and filed for review. It cannot place or propose an order.",
  fields_not_found: "Kept for review. A symbol plus a side or event could not be read from the message.",
  stale: "Kept for review. The alert says it fired more than 5 minutes before it arrived.",
  future_dated: "Kept for review. The alert's own fire time is in the future.",
};

export function signalReasonText(reason: string): string {
  return (SIGNAL_REASON_TEXT as Record<string, string | undefined>)[reason] ?? reason;
}

export type SignalBodyKind = "json" | "text";

/** TradingView sends application/json when the alert text is valid JSON, text/plain otherwise. */
export function signalBodyKind(contentType: string | null): SignalBodyKind | null {
  const type = (contentType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (type === "application/json") return "json";
  if (type === "text/plain") return "text";
  return null;
}

export interface SignalBodyVerdict {
  readonly status: SignalEventStatus;
  readonly reason: SignalReason;
  /** HTTP status returned to TradingView. */
  readonly http: number;
  /** Whether the original text is stored with the event. */
  readonly keepBody: boolean;
}

/** Checks on the message alone, for a request whose address was already verified. */
export function classifySignalBody(input: {
  readonly contentType: string | null;
  readonly declaredBytes: number | null;
  readonly body: string;
  readonly bodyBytes: number;
}): SignalBodyVerdict {
  if ((input.declaredBytes !== null && input.declaredBytes > SIGNAL_MAX_BODY_BYTES) || input.bodyBytes > SIGNAL_MAX_BODY_BYTES)
    return { status: "rejected", reason: "too_large", http: 413, keepBody: false };
  const kind = signalBodyKind(input.contentType);
  if (kind === null) return { status: "rejected", reason: "unsupported_content_type", http: 415, keepBody: true };
  if (input.body.trim() === "") return { status: "rejected", reason: "empty_body", http: 400, keepBody: false };
  if (kind === "json") {
    try {
      JSON.parse(input.body);
    } catch {
      return { status: "quarantined", reason: "malformed_json", http: 202, keepBody: true };
    }
  }
  return { status: "quarantined", reason: "format_unconfirmed", http: 202, keepBody: true };
}

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** 32 random bytes, URL-safe. Shown once; only its hash is stored. */
export function newSignalKey(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const KEY_SHAPE = /^[A-Za-z0-9_-]{40,64}$/;
export function looksLikeSignalKey(key: string): boolean {
  return KEY_SHAPE.test(key);
}

export function signalWebhookUrl(key: string): string {
  return `${SIGNAL_WEBHOOK_ORIGIN}${SIGNAL_WEBHOOK_PATH}/${key}`;
}

/** Same address, same text, same minute: one event. A replay inside the minute is a duplicate. */
export function signalFingerprintInput(keyId: string, body: string, receivedAtMs: number): string {
  return `${keyId}\n${Math.floor(receivedAtMs / 60_000)}\n${body}`;
}

/** Length-independent comparison of two hex digests. */
export function sameDigest(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
