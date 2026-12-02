import { describe, expect, it } from 'vitest';
import { normaliseEventName, parseWebhook, safeEqual, signatureMatches } from '../src/momence/webhook';
import { diagnoseSignature } from '../src/momence/signature-diagnostic';
import type { Env } from '../src/env';

const SECRET = 'test-secret';
const env = { MOMENCE_WEBHOOK_SECRET: SECRET, SIGNATURE_MODE: 'enforce' } as unknown as Env;

async function sign(secret: string, data: string, enc: 'hex' | 'b64'): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)));
  return enc === 'hex' ? [...mac].map((b) => b.toString(16).padStart(2, '0')).join('') : btoa(String.fromCharCode(...mac));
}

const inner = JSON.stringify({ timestamp: '2026-11-30T08:20:00Z', event: 'session-booking-checked-in', payload: { sessionBookingId: 1, sessionId: 2, memberId: 3 } });
const body = JSON.stringify({ payload: inner });

describe('webhook parsing', () => {
  it('normalises both event name styles', () => {
    expect(normaliseEventName('session.booked')).toBe('session-booked');
    expect(normaliseEventName('session-booked')).toBe('session-booked');
  });

  it('safeEqual compares correctly', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });

  it('accepts a valid secret and hex signature', async () => {
    const h = new Headers({ 'x-webhook-secret': SECRET, 'x-webhook-signature': await sign(SECRET, inner, 'hex'), 'x-webhook-reqeuest-id': 'r1' });
    const r = await parseWebhook(env, body, h);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.webhook.event).toBe('session-booking-checked-in');
      expect(r.webhook.requestId).toBe('r1');
      expect(r.webhook.payload.memberId).toBe(3);
    }
  });

  it('accepts a base64 signature', async () => {
    expect(await signatureMatches(SECRET, inner, await sign(SECRET, inner, 'b64'))).toBe(true);
  });

  it('rejects a wrong secret', async () => {
    const r = await parseWebhook(env, body, new Headers({ 'x-webhook-secret': 'nope' }));
    expect(r).toEqual({ ok: false, status: 401, reason: 'bad_secret' });
  });

  it('rejects a bad signature in enforce mode', async () => {
    const r = await parseWebhook(env, body, new Headers({ 'x-webhook-secret': SECRET, 'x-webhook-signature': 'deadbeef' }));
    expect(r.ok).toBe(false);
  });

  it('accepts a bad signature in log mode', async () => {
    const logEnv = { ...env, SIGNATURE_MODE: 'log' } as Env;
    const r = await parseWebhook(logEnv, body, new Headers({ 'x-webhook-secret': SECRET, 'x-webhook-signature': 'deadbeef' }));
    expect(r.ok).toBe(true);
  });

  it('rejects a body without the payload string', async () => {
    const r = await parseWebhook(env, JSON.stringify({ nope: 1 }), new Headers({ 'x-webhook-secret': SECRET }));
    expect(r.ok).toBe(false);
  });
});

describe('signature diagnostic (G1)', () => {
  const ts = '2026-11-30T08:20:00Z';
  const hmacBytes = async (key: string, data: string) => {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(data)));
  };
  const input = (signatureHeader: string) => ({ secret: SECRET, signatureHeader, rawBody: body, innerPayload: inner, timestamp: ts, headerNames: ['x-webhook-signature'] });

  it('finds a timestamp-dot-payload scheme with a prefix and base64', async () => {
    const mac = await hmacBytes(SECRET, `${ts}.${inner}`);
    const r = await diagnoseSignature(input('v1,' + btoa(String.fromCharCode(...mac))));
    expect(r.matched).toContain('secret_utf8|SHA-256|timestamp.inner|base64');
    expect(r.prefix).toBe('v1');
  });
  it('finds a signature over the raw body in hex', async () => {
    const mac = await hmacBytes(SECRET, body);
    const r = await diagnoseSignature(input([...mac].map((b) => b.toString(16).padStart(2, '0')).join('')));
    expect(r.matched).toContain('secret_utf8|SHA-256|raw_body|hex');
    expect(r.signatureShape).toBe('hex');
  });
  it('reports no match and never echoes the secret or signature', async () => {
    const r = await diagnoseSignature(input('not-a-real-signature'));
    expect(r.matched).toEqual([]);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(JSON.stringify(r)).not.toContain('not-a-real-signature');
  });
  it('logs a diagnostic on mismatch in log mode and still accepts the request', async () => {
    const lines: string[] = [];
    const orig = console.warn;
    console.warn = (m: string) => void lines.push(String(m));
    try {
      const logEnv = { ...env, SIGNATURE_MODE: 'log' } as Env;
      const r = await parseWebhook(logEnv, body, new Headers({ 'x-webhook-secret': SECRET, 'x-webhook-signature': 'deadbeef' }));
      expect(r.ok).toBe(true);
    } finally {
      console.warn = orig;
    }
    const diag = lines.find((l) => l.includes('signature_diagnostic'));
    expect(diag).toBeDefined();
    expect(diag).not.toContain(SECRET);
    expect(diag).not.toContain('deadbeef');
  });
});
