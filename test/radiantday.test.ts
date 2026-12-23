import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { markDeliveredRadiantDay, noteRadiantDayPurchase, radiantDayDecision } from '../src/handlers/radiantday';
import type { PaymentInfo } from '../src/momence/shape';

function fakeKv() {
  const store = new Map<string, string>();
  return {
    store,
    get: async (k: string, type?: string) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)!) : store.get(k)!) : null),
    put: async (k: string, v: string) => void store.set(k, v),
    delete: async (k: string) => void store.delete(k),
  };
}
const mk = (over: Partial<Env> = {}) => ({ STATE: fakeKv(), RADIANT_DAY_PROPS: 'true', RADIANT_DAY_REPEAT_DAYS: '0', FEEDBACK_FLOW_ID: 'SSy4dx', KLAVIYO_REVISION: '2025-10-15', KLAVIYO_PRIVATE_KEY: 'k', ...over }) as unknown as Env & { STATE: ReturnType<typeof fakeKv> };
const NOW = Date.parse('2026-12-24T03:00:00Z');
const DAY = 86400_000;
afterEach(() => vi.unstubAllGlobals());

describe('radiantDayDecision', () => {
  it('is off by default and when not "true"', async () => {
    const env = mk({ RADIANT_DAY_PROPS: undefined });
    expect((await radiantDayDecision(env, 1, 'a@b.co', NOW)).extra).toEqual({});
    const log = mk({ RADIANT_DAY_PROPS: 'log' });
    const d = await radiantDayDecision(log, 1, 'a@b.co', NOW);
    expect(d.extra).toEqual({});
    await d.commit();
    expect([...log.STATE.store.keys()]).toEqual([]);
  });
  it('shows once, and only writes the pending mark on commit', async () => {
    const env = mk();
    const d = await radiantDayDecision(env, 1, 'A@B.co', NOW);
    expect(d.extra).toEqual({ show_radiant_day: true });
    expect(env.STATE.store.size).toBe(0); // nothing recorded until the send worked
    await d.commit();
    expect(env.STATE.store.size).toBe(1);
  });
  it('does not show a second block while one is pending (two classes in a day)', async () => {
    const env = mk();
    await (await radiantDayDecision(env, 1, 'a@b.co', NOW)).commit();
    expect((await radiantDayDecision(env, 1, ' A@b.co ', NOW + 3600_000)).extra).toEqual({});
  });
  it('shows again if the pending block was never delivered, after the guard', async () => {
    const env = mk();
    await (await radiantDayDecision(env, 1, 'a@b.co', NOW)).commit();
    expect((await radiantDayDecision(env, 1, 'a@b.co', NOW + 7 * 3600_000)).extra).toEqual({ show_radiant_day: true });
  });
  it('never shows a buyer', async () => {
    const env = mk();
    await noteRadiantDayPurchase(env, { status: 'succeeded', memberId: 1, id: 9, itemNames: ['Radiant Day Package - 3 Classes + Workbooks + Lunch'] } as PaymentInfo);
    expect((await radiantDayDecision(env, 1, 'a@b.co', NOW)).extra).toEqual({});
  });
  it('ignores other purchases and failed payments', async () => {
    const env = mk();
    await noteRadiantDayPurchase(env, { status: 'succeeded', memberId: 1, id: 9, itemNames: ['Class | Hatha'] } as PaymentInfo);
    await noteRadiantDayPurchase(env, { status: 'failed', memberId: 2, id: 10, itemNames: ['Radiant Day'] } as PaymentInfo);
    expect(env.STATE.store.size).toBe(0);
  });
});

describe('markDeliveredRadiantDay and the repeat switch', () => {
  function stubKlaviyo(events: any[], status = 200) {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({
      data: events.map((e, i) => ({ id: `e${i}`, attributes: { datetime: e.at, event_properties: { ...e.props, 'Recipient Email Address': e.email } } })),
      links: {},
    }), { status }));
  }
  it('marks shown only after the email was received, then never again with repeat off', async () => {
    const env = mk();
    await (await radiantDayDecision(env, 1, 'a@b.co', NOW)).commit();
    stubKlaviyo([{ at: '2026-12-24T03:20:00+00:00', props: { $flow: 'SSy4dx' }, email: 'A@B.co' }]);
    expect(await markDeliveredRadiantDay(env, NOW + 30 * 60_000)).toEqual({ checked: 1, marked: 1 });
    expect(env.STATE.store.has('rdshown:1')).toBe(true);
    expect((await radiantDayDecision(env, 1, 'a@b.co', NOW + 90 * DAY)).extra).toEqual({});
  });
  it('ignores emails from other flows and guests with nothing pending', async () => {
    const env = mk();
    await (await radiantDayDecision(env, 1, 'a@b.co', NOW)).commit();
    stubKlaviyo([
      { at: '2026-12-24T03:20:00+00:00', props: { $flow: 'OTHER' }, email: 'a@b.co' },
      { at: '2026-12-24T03:21:00+00:00', props: { $flow: 'SSy4dx' }, email: 'someone@else.co' },
    ]);
    expect(await markDeliveredRadiantDay(env, NOW + 30 * 60_000)).toEqual({ checked: 1, marked: 0 });
    expect(env.STATE.store.has('rdshown:1')).toBe(false);
  });
  it('shows again after 60 days only when the switch is on', async () => {
    const env = mk({ RADIANT_DAY_REPEAT_DAYS: '60' });
    env.STATE.store.set('rdshown:1', JSON.stringify({ at: new Date(NOW).toISOString() }));
    expect((await radiantDayDecision(env, 1, 'a@b.co', NOW + 59 * DAY)).extra).toEqual({});
    expect((await radiantDayDecision(env, 1, 'a@b.co', NOW + 61 * DAY)).extra).toEqual({ show_radiant_day: true });
  });
  it('survives a Klaviyo refusal and does not move the cursor', async () => {
    const env = mk();
    stubKlaviyo([], 403);
    expect(await markDeliveredRadiantDay(env, NOW)).toEqual({ checked: 0, marked: 0 });
    expect(env.STATE.store.has('rdpoll:cursor')).toBe(false);
  });
  it('log mode reads Klaviyo but marks nothing', async () => {
    const env = mk({ RADIANT_DAY_PROPS: 'log' });
    stubKlaviyo([{ at: '2026-12-24T03:20:00+00:00', props: { $flow: 'SSy4dx' }, email: 'a@b.co' }]);
    expect(await markDeliveredRadiantDay(env, NOW)).toEqual({ checked: 1, marked: 0 });
    expect(env.STATE.store.has('rdshown:1')).toBe(false);
  });
});
