/**
 * Stores incoming OptiTrade / TradingView alerts. Intake only: this module
 * must never import an order, paper, proposal or credential module
 * (guarded by signal-intake-guard.test.ts). An alert cannot place a trade.
 */
import {
  classifySignalBody,
  signalBodyKind,
  looksLikeSignalKey,
  sameDigest,
  sha256Hex,
  signalFingerprintInput,
  SIGNAL_LOG_CEILING_PER_MINUTE,
  SIGNAL_RATE_PER_MINUTE,
  SIGNAL_UNAUTHORIZED_LOG_PER_MINUTE,
  utf8Bytes,
  type SignalEventStatus,
  type SignalReason,
} from "@/domain/signal-intake";
import { parseSignalAlert, signalDetailsText, signalParseVerdict, type ParsedSignal } from "@/domain/signal-parse";

export interface SignalKeyRow {
  readonly id: string;
  readonly keyHash: string;
  readonly sourceId: string | null;
  readonly revokedAt: string | null;
}

export interface SignalEventInsert {
  readonly keyId: string | null;
  readonly sourceId: string | null;
  readonly status: SignalEventStatus;
  readonly reason: SignalReason;
  readonly contentType: string | null;
  readonly bodyBytes: number;
  readonly rawBody: string | null;
  readonly fingerprint: string | null;
  readonly receivedAt: string;
  /** Fields the message stated. Absent on rows that were never read for fields. */
  readonly parsed?: ParsedSignal;
}

export interface SignalIntakeDeps {
  findKey(hash: string): Promise<SignalKeyRow | null>;
  /** null when the source row is missing. */
  sourceEnabled(id: string): Promise<boolean | null>;
  /** Events on this address since the time; null key counts unauthorized attempts. */
  countSince(keyId: string | null, sinceIso: string): Promise<number>;
  insertEvent(row: SignalEventInsert): Promise<"ok" | "duplicate">;
  touchKey(id: string, atIso: string): Promise<void>;
}

export interface SignalIntakeResult {
  readonly http: number;
  readonly status: SignalEventStatus | "dropped";
  readonly reason: SignalReason;
}

export async function receiveSignal(
  deps: SignalIntakeDeps,
  input: { key: string; contentType: string | null; declaredBytes: number | null; body: string; now: number },
): Promise<SignalIntakeResult> {
  const receivedAt = new Date(input.now).toISOString();
  const minuteAgo = new Date(input.now - 60_000).toISOString();
  const bodyBytes = utf8Bytes(input.body);

  let key: SignalKeyRow | null = null;
  if (looksLikeSignalKey(input.key)) {
    const hash = await sha256Hex(input.key);
    const found = await deps.findKey(hash);
    if (found && sameDigest(found.keyHash, hash) && found.revokedAt === null) key = found;
  }
  if (!key) {
    // The body of an unverified caller is never stored.
    if ((await deps.countSince(null, minuteAgo)) < SIGNAL_UNAUTHORIZED_LOG_PER_MINUTE) {
      await deps.insertEvent({ keyId: null, sourceId: null, status: "rejected", reason: "unauthorized", contentType: input.contentType?.slice(0, 120) ?? null, bodyBytes, rawBody: null, fingerprint: null, receivedAt });
    }
    return { http: 401, status: "rejected", reason: "unauthorized" };
  }

  const recent = await deps.countSince(key.id, minuteAgo);
  if (recent >= SIGNAL_LOG_CEILING_PER_MINUTE) return { http: 429, status: "dropped", reason: "rate_limited" };
  const base = { keyId: key.id, sourceId: key.sourceId, contentType: input.contentType?.slice(0, 120) ?? null, bodyBytes, receivedAt };
  if (recent >= SIGNAL_RATE_PER_MINUTE) {
    await deps.insertEvent({ ...base, status: "rejected", reason: "rate_limited", rawBody: null, fingerprint: null });
    return { http: 429, status: "rejected", reason: "rate_limited" };
  }

  const verdict = classifySignalBody({ contentType: input.contentType, declaredBytes: input.declaredBytes, body: input.body, bodyBytes });
  const rawBody = verdict.keepBody ? input.body : null;
  if (verdict.status === "rejected") {
    await deps.insertEvent({ ...base, status: "rejected", reason: verdict.reason, rawBody, fingerprint: null });
    return { http: verdict.http, status: "rejected", reason: verdict.reason };
  }

  if (key.sourceId !== null && (await deps.sourceEnabled(key.sourceId)) !== true) {
    await deps.insertEvent({ ...base, status: "rejected", reason: "source_disabled", rawBody, fingerprint: null });
    return { http: 202, status: "rejected", reason: "source_disabled" };
  }

  // Well-formed alerts are read for their stated fields. The outcome is a review status only.
  let outcome: { status: SignalEventStatus; reason: SignalReason } = { status: verdict.status, reason: verdict.reason };
  let parsed: ParsedSignal | undefined;
  const kind = signalBodyKind(input.contentType);
  if (verdict.reason === "format_unconfirmed" && kind !== null) {
    parsed = parseSignalAlert(input.body, kind);
    outcome = signalParseVerdict(parsed, input.now);
  }

  const fingerprint = await sha256Hex(signalFingerprintInput(key.id, input.body, input.now));
  const written = await deps.insertEvent({ ...base, status: outcome.status, reason: outcome.reason, rawBody, fingerprint, ...(parsed ? { parsed } : {}) });
  await deps.touchKey(key.id, receivedAt);
  if (written === "duplicate") {
    await deps.insertEvent({ ...base, status: "duplicate", reason: "duplicate", rawBody, fingerprint: null });
    return { http: 202, status: "duplicate", reason: "duplicate" };
  }
  return { http: verdict.http, status: outcome.status, reason: outcome.reason };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = { from: (table: string) => any };

export async function signalIntakeDb(): Promise<Loose> {
  return (await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as Loose;
}

export function signalIntakeDeps(db: Loose): SignalIntakeDeps {
  return {
    async findKey(hash) {
      const { data, error } = await db.from("signal_webhook_keys").select("id,key_hash,source_id,revoked_at").eq("key_hash", hash).maybeSingle();
      if (error) throw new Error("signal key read failed");
      return data ? { id: data.id, keyHash: data.key_hash, sourceId: data.source_id, revokedAt: data.revoked_at } : null;
    },
    async sourceEnabled(id) {
      const { data, error } = await db.from("signal_sources").select("enabled").eq("id", id).maybeSingle();
      if (error) throw new Error("signal source read failed");
      return data ? data.enabled === true : null;
    },
    async countSince(keyId, sinceIso) {
      let q = db.from("signal_events").select("id", { count: "exact", head: true }).gte("received_at", sinceIso);
      q = keyId === null ? q.is("key_id", null) : q.eq("key_id", keyId);
      const { count, error } = await q;
      if (error || typeof count !== "number") throw new Error("signal event count failed");
      return count;
    },
    async insertEvent(row) {
      const { error } = await db.from("signal_events").insert({
        key_id: row.keyId, source_id: row.sourceId, status: row.status, reason: row.reason, content_type: row.contentType,
        body_bytes: row.bodyBytes, raw_body: row.rawBody, fingerprint: row.fingerprint, received_at: row.receivedAt,
        ...(row.parsed
          ? {
              symbol: row.parsed.symbol, exchange: row.parsed.exchange, timeframe: row.parsed.timeframe, direction: row.parsed.direction,
              event_type: row.parsed.eventType, signal_at: row.parsed.signalAt, fields: row.parsed.fields,
            }
          : {}),
      });
      if (!error) return "ok";
      if (error.code === "23505") return "duplicate";
      throw new Error("signal event write failed");
    },
    async touchKey(id, atIso) {
      await db.from("signal_webhook_keys").update({ last_used_at: atIso }).eq("id", id);
    },
  };
}

export interface HolderSignalRow {
  readonly id: string;
  readonly receivedAt: string;
  readonly strategy: string | null;
  readonly symbol: string | null;
  readonly timeframe: string | null;
  readonly direction: string | null;
  readonly eventType: string | null;
  /** Stated price, stop, target and quantity, when the alert carried them. */
  readonly details: string | null;
  readonly status: string;
  readonly reason: string;
}

/** Verified-address alerts only, without the original message text. */
export async function recentHolderSignals(limit: number): Promise<HolderSignalRow[]> {
  const db = await signalIntakeDb();
  const [events, sources] = await Promise.all([
    db.from("signal_events").select("id,received_at,source_id,symbol,timeframe,direction,event_type,fields,status,reason")
      .not("key_id", "is", null).in("status", ["accepted", "quarantined"]).order("received_at", { ascending: false }).limit(limit),
    db.from("signal_sources").select("id,name"),
  ]);
  if (events.error || sources.error) throw new Error("signal history read failed");
  const names = new Map<string, string>((sources.data ?? []).map((s: { id: string; name: string }) => [s.id, s.name]));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return (events.data ?? []).map((e: any) => ({
    id: e.id, receivedAt: e.received_at, strategy: e.source_id ? names.get(e.source_id) ?? null : null,
    symbol: e.symbol, timeframe: e.timeframe, direction: e.direction, eventType: e.event_type, details: signalDetailsText(e.fields), status: e.status, reason: e.reason,
  }));
}
