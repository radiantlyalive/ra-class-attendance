import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { buildFollowUpEvent, METRICS } from '../src/events';
import { sendPostClassFollowUps } from '../src/handlers/followup';
import type { HostSessionBookingDto, SessionInfo } from '../src/momence/shape';

const NOW = Date.parse('2026-12-02T06:00:00Z');

function fakeKv() {
  const store = new Map<string, string>([['momence:token', JSON.stringify({ access: 't', refresh: null, expiresAt: 4102444800000 /* year 2100, so the real clock never matters */ })]]);
  return {
    store,
    get: async (k: string, type?: string) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
    put: async (k: string, v: string) => void store.set(k, v),
    list: async ({ prefix }: { prefix: string }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }),
    delete: async (k: string) => void store.delete(k),
  };
}

const session = (id: number, endsAt: string, extra: object = {}) => ({
  id, name: `Class | Test ${id}`, type: 'fitness', startsAt: '2026-12-02T03:30:00Z', endsAt, teacher: { id: 1, firstName: 'Niko', lastName: 'K' },
  isCancelled: false, isDraft: false, inPersonLocation: { id: 1, name: 'Radiantly Alive Ubud' }, ...extra,
});

const booking = (id: number, over: Partial<HostSessionBookingDto> = {}, email = 'Guest@Example.com'): HostSessionBookingDto => ({
  id, member: { id: id + 1000, firstName: 'Guest', lastName: 'One', email, phoneNumber: null },
  checkedIn: true, ticketsBought: 1, createdAt: '2026-12-01T00:00:00Z', cancelledAt: null, ...over,
});

interface Setup { env: Env; kv: ReturnType<typeof fakeKv>; klaviyo: any[]; }

function setup(opts: { sessions: object[]; bookings: Record<number, HostSessionBookingDto[] | 'fail'>; dryRun?: boolean }): Setup {
  const kv = fakeKv();
  const klaviyo: any[] = [];
  vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
    const u = new URL(String(input));
    if (u.host === 'a.klaviyo.com') {
      klaviyo.push(JSON.parse(String(init?.body)));
      return new Response('', { status: 202 });
    }
    if (u.pathname === '/api/v2/host/sessions') {
      return Response.json({ pagination: { page: 0, pageSize: 200, totalCount: opts.sessions.length }, payload: opts.sessions });
    }
    const m = u.pathname.match(/^\/api\/v2\/host\/sessions\/(\d+)\/bookings$/);
    if (m) {
      const b = opts.bookings[Number(m[1])];
      if (b === 'fail') return new Response('boom', { status: 500 });
      const all = b ?? [];
      // Mimic the API: the Worker asks for includeCancelled=false, but return everything and let the Worker filter.
      return Response.json({ pagination: { page: 0, pageSize: 100, totalCount: all.length }, payload: all });
    }
    return new Response('not found', { status: 404 });
  });
  const env = { STATE: kv, DRY_RUN: opts.dryRun ? 'true' : 'false', KLAVIYO_PRIVATE_KEY: 'k', KLAVIYO_REVISION: '2025-10-15', MOMENCE_BASE_URL: 'https://api.momence.com/api/v2' } as unknown as Env;
  return { env, kv, klaviyo };
}

afterEach(() => vi.unstubAllGlobals());

describe('buildFollowUpEvent', () => {
  const s: SessionInfo = { id: 9, name: 'Class | Hatha', type: 'fitness', startsAt: '2026-12-02T03:00:00Z', endsAt: '2026-12-02T04:30:00Z', teacherName: 'Niko K', locationName: 'Radiantly Alive Ubud' };
  it('builds the event 60 minutes after the end with a stable unique id', () => {
    const e = buildFollowUpEvent(s, booking(55))!;
    expect(e.metric).toBe(METRICS.classFollowUpDue);
    expect(e.metric).toBe('Class Follow-up Due');
    expect(e.email).toBe('guest@example.com');
    expect(e.uniqueId).toBe('class-followup-due:55');
    expect(e.time).toBe('2026-12-02T05:30:00.000Z');
    expect(e.properties).toMatchObject({ session_type: 'fitness', session_end_local: '2026-12-02T12:30:00+08:00', source: 'momence' });
  });
  it('returns null with no email or no end time', () => {
    expect(buildFollowUpEvent(s, booking(1, {}, ''))).toBeNull();
    expect(buildFollowUpEvent({ ...s, endsAt: null }, booking(1))).toBeNull();
  });
});

describe('sendPostClassFollowUps', () => {
  it('sends one event per checked-in, not-cancelled booking of a session that ended 75 minutes ago', async () => {
    const { env, klaviyo } = setup({
      sessions: [session(1, '2026-12-02T04:45:00Z')],
      bookings: { 1: [booking(10), booking(11, { checkedIn: false }), booking(12, { cancelledAt: '2026-12-01T10:00:00Z' }), booking(13, {}, '')] },
    });
    const r = await sendPostClassFollowUps(env, NOW);
    expect(r).toMatchObject({ sessions: 1, sent: 1, skipped: 1, failedSessions: 0 });
    expect(klaviyo).toHaveLength(1);
    expect(klaviyo[0].data.attributes.unique_id).toBe('class-followup-due:10');
    expect(klaviyo[0].data.attributes.metric.data.attributes.name).toBe('Class Follow-up Due');
  });

  it('ignores sessions that ended less than 60 minutes ago or more than 3 hours ago', async () => {
    const { env, klaviyo } = setup({
      sessions: [session(2, '2026-12-02T05:15:00Z'), session(3, '2026-12-02T02:00:00Z')],
      bookings: { 2: [booking(20)], 3: [booking(30)] },
    });
    const r = await sendPostClassFollowUps(env, NOW);
    expect(r.sessions).toBe(0);
    expect(klaviyo).toHaveLength(0);
  });

  it('does not send the same booking twice on the next run', async () => {
    const { env, klaviyo } = setup({ sessions: [session(1, '2026-12-02T04:45:00Z')], bookings: { 1: [booking(10)] } });
    await sendPostClassFollowUps(env, NOW);
    await sendPostClassFollowUps(env, NOW + 30 * 60_000);
    expect(klaviyo).toHaveLength(1);
  });

  it('sends nothing and marks nothing in dry run', async () => {
    const dry = setup({ sessions: [session(1, '2026-12-02T04:45:00Z')], bookings: { 1: [booking(10)] }, dryRun: true });
    await sendPostClassFollowUps(dry.env, NOW);
    expect(dry.klaviyo).toHaveLength(0);
    expect([...dry.kv.store.keys()].some((k) => k.startsWith('followup:'))).toBe(false);
  });

  it('one failing session does not block the others', async () => {
    const { env, klaviyo } = setup({
      sessions: [session(1, '2026-12-02T04:45:00Z'), session(2, '2026-12-02T04:40:00Z')],
      bookings: { 1: 'fail', 2: [booking(20)] },
    });
    const r = await sendPostClassFollowUps(env, NOW);
    expect(r).toMatchObject({ sessions: 2, sent: 1, failedSessions: 1 });
    expect(klaviyo).toHaveLength(1);
  });

  it('skips cancelled and draft sessions', async () => {
    const { env, klaviyo } = setup({
      sessions: [session(1, '2026-12-02T04:45:00Z', { isCancelled: true }), session(2, '2026-12-02T04:45:00Z', { isDraft: true })],
      bookings: { 1: [booking(10)], 2: [booking(20)] },
    });
    const r = await sendPostClassFollowUps(env, NOW);
    expect(r.sessions).toBe(0);
    expect(klaviyo).toHaveLength(0);
  });
});

describe('feedback link on the follow-up event', () => {
  it('adds feedback_url and saves the form meta when the secret is set, and omits both otherwise', async () => {
    const s = setup({ sessions: [session(1, '2026-12-02T04:45:00Z')], bookings: { 1: [booking(10)] } });
    Object.assign(s.env, { FEEDBACK_SIGNING_SECRET: 'sec', FEEDBACK_BASE_URL: 'https://w.example' });
    await sendPostClassFollowUps(s.env, NOW);
    const props = s.klaviyo[0].data.attributes.properties;
    expect(props.feedback_url).toMatch(/^https:\/\/w\.example\/feedback\?t=/);
    expect(JSON.parse(s.kv.store.get('fbmeta:10')!)).toMatchObject({ firstName: 'Guest', sessionName: 'Class | Test 1' });

    const n = setup({ sessions: [session(1, '2026-12-02T04:45:00Z')], bookings: { 1: [booking(10)] } });
    await sendPostClassFollowUps(n.env, NOW);
    expect(n.klaviyo[0].data.attributes.properties.feedback_url).toBeUndefined();
    expect(n.kv.store.has('fbmeta:10')).toBe(false);
  });
});
