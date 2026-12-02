import type { Env } from '../env';
import { diagnoseSignature } from './signature-diagnostic';

export interface ParsedWebhook {
  event: string; // normalised, e.g. "session-booking-checked-in"
  timestamp: string;
  payload: Record<string, any>;
  requestId: string | null;
}

export type WebhookResult =
  | { ok: true; webhook: ParsedWebhook }
  | { ok: false; status: number; reason: string };

const enc = new TextEncoder();

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

async function hmacSha256(key: string, data: string): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(data)));
}

const toHex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const toBase64 = (b: Uint8Array): string => btoa(String.fromCharCode(...b));

/**
 * ASSUMPTION (docs do not state it): signature = HMAC-SHA256 of the inner payload string,
 * keyed with the webhook secret, encoded as hex or base64. Accept either encoding.
 * PLAN.md phase 1 requires confirming this against a real captured webhook.
 */
export async function signatureMatches(secret: string, signedString: string, header: string): Promise<boolean> {
  const mac = await hmacSha256(secret, signedString);
  const got = header.trim();
  return safeEqual(got.toLowerCase(), toHex(mac)) || safeEqual(got, toBase64(mac));
}

/** "session.booked" and "session-booked" both become "session-booked". */
export function normaliseEventName(name: string): string {
  return name.trim().toLowerCase().replace(/[._\s]+/g, '-');
}

export async function parseWebhook(env: Env, rawBody: string, headers: Headers): Promise<WebhookResult> {
  const secretHeader = headers.get('x-webhook-secret');
  if (!secretHeader || !safeEqual(secretHeader, env.MOMENCE_WEBHOOK_SECRET)) {
    return { ok: false, status: 401, reason: 'bad_secret' };
  }

  let outer: any;
  try {
    outer = JSON.parse(rawBody);
  } catch {
    return { ok: false, status: 400, reason: 'bad_json' };
  }
  if (typeof outer?.payload !== 'string') return { ok: false, status: 400, reason: 'missing_payload_string' };

  const sig = headers.get('x-webhook-signature');
  if (sig) {
    const good = await signatureMatches(env.MOMENCE_WEBHOOK_SECRET, outer.payload, sig);
    if (!good) {
      if ((env.SIGNATURE_MODE ?? 'log') === 'enforce') return { ok: false, status: 401, reason: 'bad_signature' };
      console.warn(JSON.stringify({ level: 'warn', msg: 'signature_mismatch_logged_only' }));
      await logSignatureDiagnostic(env, rawBody, outer.payload, sig, headers);
    }
  } else if ((env.SIGNATURE_MODE ?? 'log') === 'enforce') {
    return { ok: false, status: 401, reason: 'missing_signature' };
  }

  let inner: any;
  try {
    inner = JSON.parse(outer.payload);
  } catch {
    return { ok: false, status: 400, reason: 'bad_inner_json' };
  }
  if (typeof inner?.event !== 'string') return { ok: false, status: 400, reason: 'missing_event' };

  return {
    ok: true,
    webhook: {
      event: normaliseEventName(inner.event),
      timestamp: String(inner.timestamp ?? new Date().toISOString()),
      payload: (inner.payload ?? {}) as Record<string, any>,
      // The docs spell this header "x-webhook-reqeuest-id". Accept both spellings.
      requestId: headers.get('x-webhook-reqeuest-id') ?? headers.get('x-webhook-request-id'),
    },
  };
}

/** G1 diagnostic: logs which candidate scheme matched, never secrets, signatures, bodies or header values. */
async function logSignatureDiagnostic(env: Env, rawBody: string, innerPayload: string, sig: string, headers: Headers): Promise<void> {
  try {
    let timestamp: string | null = headers.get('x-webhook-timestamp');
    try {
      const t = JSON.parse(innerPayload)?.timestamp;
      if (!timestamp && t !== undefined) timestamp = String(t);
    } catch {
      /* inner payload is validated later */
    }
    const headerNames = [...headers.keys()].filter((n) => n.startsWith('x-webhook') || n === 'content-type');
    const r = await diagnoseSignature({ secret: env.MOMENCE_WEBHOOK_SECRET, signatureHeader: sig, rawBody, innerPayload, timestamp, headerNames });
    console.warn(JSON.stringify({ level: 'warn', msg: 'signature_diagnostic', ...r }));
  } catch {
    console.warn(JSON.stringify({ level: 'warn', msg: 'signature_diagnostic_failed' }));
  }
}
