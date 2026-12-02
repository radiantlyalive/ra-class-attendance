import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { MomenceClient } from '../src/momence/client';

function fakeKv(initial: Record<string, unknown> = {}) {
  const store = new Map<string, string>(Object.entries(initial).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    store,
    get: async (k: string) => (store.has(k) ? JSON.parse(store.get(k)!) : null),
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
  };
}

const detail = { id: 9, name: 'RA Vinyasa', startsAt: '2026-11-30T08:00:00Z', endsAt: '2026-11-30T09:30:00Z', teacher: null, isCancelled: false, inPersonLocation: null };
const listItem = { ...detail, type: 'fitness' };

function setup(routes: Record<string, unknown>) {
  const kv = fakeKv({ 'momence:token': { access: 't', refresh: null, expiresAt: Date.now() + 3600_000 } });
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: URL) => {
    calls.push(url.pathname);
    const body = routes[url.pathname];
    return new Response(JSON.stringify(body ?? {}), { status: body === undefined ? 404 : 200 });
  });
  const env = { STATE: kv, MOMENCE_BASE_URL: 'https://api.momence.com/api/v2' } as unknown as Env;
  return { client: new MomenceClient(env), kv, calls };
}

afterEach(() => vi.unstubAllGlobals());

describe('MomenceClient.getSession (conflict C1)', () => {
  it('takes the type from the sessions list because the detail has none, then caches it', async () => {
    const { client, kv, calls } = setup({
      '/api/v2/host/sessions/9': detail,
      '/api/v2/host/sessions': { pagination: { page: 0, pageSize: 200, totalCount: 1 }, payload: [listItem] },
    });
    expect((await client.getSession(9)).type).toBe('fitness');
    expect(kv.store.has('session:9')).toBe(true);
    await client.getSession(9);
    expect(calls.filter((c) => c === '/api/v2/host/sessions/9')).toHaveLength(1);
  });

  it('returns unknown and does not cache when the list does not contain the session', async () => {
    const { client, kv } = setup({
      '/api/v2/host/sessions/9': detail,
      '/api/v2/host/sessions': { pagination: { page: 0, pageSize: 200, totalCount: 0 }, payload: [] },
    });
    expect((await client.getSession(9)).type).toBe('unknown');
    expect(kv.store.has('session:9')).toBe(false);
  });

  it('uses a type delivered by a session webhook and skips the API', async () => {
    const { client, calls } = setup({});
    await client.cacheSessionFromWebhook({ sessionId: 9, name: 'RA Vinyasa', type: 'fitness' });
    expect((await client.getSession(9)).type).toBe('fitness');
    expect(calls).toHaveLength(0);
  });

  it('drops a stale cache entry when a session webhook has no type', async () => {
    const { client, kv } = setup({});
    await client.cacheSessionFromWebhook({ sessionId: 9, name: 'RA Vinyasa', type: 'fitness' });
    await client.cacheSessionFromWebhook({ sessionId: 9, name: 'Renamed' });
    expect(kv.store.has('session:9')).toBe(false);
  });
});
