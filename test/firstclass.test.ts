import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { firstClassExtra, isFirstClass } from '../src/handlers/firstclass';
import { MomenceClient } from '../src/momence/client';
import type { SessionInfo } from '../src/momence/shape';

function fakeKv() {
  const store = new Map<string, string>([['momence:token', JSON.stringify({ access: 't', refresh: null, expiresAt: 4102444800000 })]]);
  return { store, get: async (k: string, type?: string) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)!) : store.get(k)!) : null), put: async (k: string, v: string) => void store.set(k, v) };
}

const THIS: SessionInfo = { id: 500, name: 'Class | Hatha', type: 'fitness', startsAt: '2026-12-23T01:00:00Z', endsAt: '2026-12-23T02:15:00Z' } as SessionInfo;

const row = (sid: number, startsAt: string, over: object = {}) => ({
  id: sid * 10, checkedIn: true, cancelledAt: null, roomSpotId: null, createdAt: startsAt,
  session: { id: sid, name: 'x', type: 'fitness', startsAt }, ...over,
});

function setup(rows: object[] | 'fail', mode?: string) {
  const kv = fakeKv();
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (input: any) => {
    const u = new URL(String(input));
    calls.push(u.pathname + u.search);
    if (rows === 'fail') return new Response('no', { status: 500 });
    return new Response(JSON.stringify({ pagination: { page: 0, pageSize: 100, totalCount: rows.length }, payload: rows }), { status: 200 });
  });
  const env = { STATE: kv, MOMENCE_BASE_URL: 'https://api.momence.com/api/v2', CLASS_SESSION_TYPES: 'fitness,special-event-new', FIRST_CLASS_PROPS: mode } as unknown as Env;
  return { env, kv, calls, momence: new MomenceClient(env) };
}

afterEach(() => vi.unstubAllGlobals());

describe('isFirstClass', () => {
  it('is first when the only class is this one', async () => {
    const s = setup([row(500, '2026-12-23T01:00:00Z')]);
    expect(await isFirstClass(s.env, s.momence, 7, THIS)).toBe(true);
  });
  it('is not first with an earlier checked-in class, and remembers it', async () => {
    const s = setup([row(400, '2026-11-01T01:00:00Z'), row(500, '2026-12-23T01:00:00Z')]);
    expect(await isFirstClass(s.env, s.momence, 7, THIS)).toBe(false);
    expect(s.kv.store.has('notfirst:7')).toBe(true);
    const before = s.calls.length;
    expect(await isFirstClass(s.env, s.momence, 7, THIS)).toBe(false);
    expect(s.calls.length).toBe(before); // second answer came from KV
  });
  it('ignores cancelled, not checked in, later, and non-class sessions', async () => {
    const s = setup([
      row(1, '2026-11-01T01:00:00Z', { cancelledAt: '2026-10-31T00:00:00Z' }),
      row(2, '2026-11-02T01:00:00Z', { checkedIn: false }),
      row(3, '2026-11-03T01:00:00Z', { session: { id: 3, type: 'private', startsAt: '2026-11-03T01:00:00Z' } }),
      row(4, '2026-12-24T01:00:00Z'),
      row(500, '2026-12-23T01:00:00Z'),
    ]);
    expect(await isFirstClass(s.env, s.momence, 7, THIS)).toBe(true);
  });
  it('returns null when Momence fails', async () => {
    const s = setup('fail');
    expect(await isFirstClass(s.env, s.momence, 7, THIS)).toBeNull();
  });
});

describe('firstClassExtra', () => {
  it('does nothing and makes no call when off', async () => {
    const s = setup([]);
    expect(await firstClassExtra(s.env, s.momence, 7, THIS)).toEqual({});
    expect(s.calls.length).toBe(0);
  });
  it('log mode checks but adds nothing', async () => {
    const s = setup([row(500, '2026-12-23T01:00:00Z')], 'log');
    expect(await firstClassExtra(s.env, s.momence, 7, THIS)).toEqual({});
    expect(s.calls.length).toBe(1);
  });
  it('true mode adds first_class, and nothing on failure', async () => {
    const a = setup([row(500, '2026-12-23T01:00:00Z')], 'true');
    expect(await firstClassExtra(a.env, a.momence, 7, THIS)).toEqual({ first_class: true });
    const b = setup('fail', 'true');
    expect(await firstClassExtra(b.env, b.momence, 7, THIS)).toEqual({});
  });
});
