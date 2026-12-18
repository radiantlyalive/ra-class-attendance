import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { processWebhook } from '../src/handlers/process';

describe('processWebhook profile events', () => {
  const wh = { event: 'member-assigned', timestamp: 't', requestId: null, payload: { email: 'a@b.co', firstName: 'A', lastName: 'B' } };

  it('reports dry_run, not sent, when DRY_RUN is true', async () => {
    expect(await processWebhook({ DRY_RUN: 'true' } as unknown as Env, wh)).toBe('dry_run');
  });
  it('skips a member-assigned event with no email', async () => {
    expect(await processWebhook({ DRY_RUN: 'true' } as unknown as Env, { ...wh, payload: {} })).toBe('skipped');
  });
});

import { afterEach, vi } from 'vitest';
afterEach(() => vi.unstubAllGlobals());

describe('processWebhook when the session cannot be read', () => {
  const wh = { event: 'session-booking-cancelled', timestamp: '2026-12-02T07:35:00Z', requestId: null, payload: { sessionId: 147736871, sessionBookingId: 5, memberId: 9, targetMemberId: 9 } };

  function run(sessionStatus: number) {
    const klaviyo: any[] = [];
    vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
      const u = new URL(String(input));
      if (u.host === 'a.klaviyo.com') { klaviyo.push(JSON.parse(String(init?.body))); return new Response('', { status: 202 }); }
      if (u.pathname.endsWith('/host/sessions/147736871')) return new Response('no', { status: sessionStatus });
      if (u.pathname.endsWith('/host/members/9')) return Response.json({ id: 9, firstName: 'A', lastName: 'B', email: 'a@b.co', phoneNumber: null });
      return new Response('nf', { status: 404 });
    });
    const store = new Map<string, string>([['momence:token', JSON.stringify({ access: 't', refresh: null, expiresAt: 4102444800000 })]]);
    const env = {
      DRY_RUN: 'false', KLAVIYO_PRIVATE_KEY: 'k', KLAVIYO_REVISION: '2025-10-15', MOMENCE_BASE_URL: 'https://api.momence.com/api/v2', CLASS_SESSION_TYPES: 'fitness',
      STATE: { get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null), put: async (k: string, v: string) => void store.set(k, v), list: async () => ({ keys: [], list_complete: true }) },
    } as unknown as Env;
    return { env, klaviyo };
  }

  it('sends the event with ids only on 403, instead of failing forever', async () => {
    const { env, klaviyo } = run(403);
    expect(await processWebhook(env, wh as any)).toBe('sent');
    expect(klaviyo[0].data.attributes.properties).toMatchObject({ session_id: 147736871, session_lookup: 'unavailable', session_type: 'unknown' });
  });
  it('still throws on a server error so Momence retries', async () => {
    const { env } = run(500);
    await expect(processWebhook(env, wh as any)).rejects.toThrow('momence_get_500');
  });
});
