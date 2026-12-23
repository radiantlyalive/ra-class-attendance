import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { alertCase, buildAlertEmail, findLowRatings, flushPendingLowFeedback, handleLowFeedback } from '../src/feedback/lowscore';
import type { FeedbackRecord } from '../src/feedback/store';
import { handleFeedback } from '../src/feedback/handler';
import { saveMeta } from '../src/feedback/store';
import { buildFeedbackUrl } from '../src/feedback/handler';

const NOW = Date.parse('2026-12-23T06:00:00Z');

function env(extra: Record<string, string> = {}): Env {
  const store = new Map<string, string>();
  return {
    DRY_RUN: 'false', KLAVIYO_REVISION: '2025-10-15', KLAVIYO_PRIVATE_KEY: 'pk', MOMENCE_BASE_URL: 'https://m.example/api/v2',
    MOMENCE_CLIENT_ID: 'a', MOMENCE_CLIENT_SECRET: 'b', MOMENCE_USERNAME: 'c', MOMENCE_PASSWORD: 'd',
    FEEDBACK_SIGNING_SECRET: 'sec', FEEDBACK_BASE_URL: 'https://w.example',
    SHEET_WEBHOOK_URL: 'https://script.example/exec', SHEET_WEBHOOK_KEY: 'k',
    ...extra,
    STATE: {
      get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
      put: async (k: string, v: string) => void store.set(k, v),
      delete: async (k: string) => void store.delete(k),
      list: async ({ prefix }: { prefix: string }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
    },
  } as unknown as Env;
}

const rec = (ratings: Record<string, number>, text: Record<string, string> = {}): FeedbackRecord => ({
  firstName: 'Anna', sessionName: 'Class | RA Vinyasa', classType: 'vinyasa', teacherName: 'Kadek', sessionStart: '2026-12-23T01:00:00Z', sessionEnd: '2026-12-23T02:15:00Z',
  bookingId: 77, sessionId: 9, memberId: 1055, submittedAt: '2026-12-23T04:00:00Z', answers: { ratings, text },
});

interface Call { url: string; body: any }
function stubNet(opts: { script?: 'ok' | 'fail'; klaviyo?: number } = {}) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body && typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : undefined;
    calls.push({ url, body });
    if (url.includes('/auth/token')) return Response.json({ access_token: 't', expires_in: 3600 });
    if (url.includes('/host/members/')) return Response.json({ id: 1055, firstName: 'Anna', lastName: 'Davies', email: 'Anna@Example.com', phoneNumber: '+62 811 000' });
    if (url.startsWith('https://script.example')) return opts.script === 'fail' ? new Response('boom', { status: 500 }) : Response.json({ ok: true });
    if (url.includes('klaviyo.com')) return new Response('{}', { status: opts.klaviyo ?? 202 });
    return new Response('{}', { status: 404 });
  });
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe('findLowRatings', () => {
  it('flags any rating of 1 or 2 and nothing above', () => {
    expect(findLowRatings({ feeling: 4, class: 3, teacher: 2, reception: 1 }).map((l) => `${l.key}:${l.value}`)).toEqual(['teacher:2', 'reception:1']);
    expect(findLowRatings({ feeling: 5, class: 3, teacher: 3 })).toEqual([]);
    expect(findLowRatings({})).toEqual([]);
  });
});

describe('alertCase', () => {
  it('alerts on a 1 or 2, on a 3 with a comment, and not on a 3 without a comment or a 4 with one', () => {
    expect(alertCase(rec({ teacher: 2, class: 5 }))?.kind).toBe('low');
    expect(alertCase(rec({ teacher: 3, class: 5 }, { anything_else: 'The room was too hot.' }))?.kind).toBe('comment');
    expect(alertCase(rec({ teacher: 3, class: 5 }))).toBeNull();
    expect(alertCase(rec({ teacher: 4, class: 5 }, { anything_else: 'Lovely.' }))).toBeNull();
    expect(alertCase(rec({ teacher: 3 }, { anything_else: '   ' }))).toBeNull();
  });
  it('a 1 or 2 wins over a 3 with a comment', () => {
    const c = alertCase(rec({ teacher: 1, studio: 3 }, { anything_else: 'x' }))!;
    expect(c.kind).toBe('low');
    expect(c.ratings.map((l) => l.key)).toEqual(['teacher']);
  });
});

describe('buildAlertEmail', () => {
  it('words a 3 with a comment as something to review', () => {
    const r = rec({ studio: 3, class: 5 }, { anything_else: 'It was too hot.' });
    const { subject, body } = buildAlertEmail(r, alertCase(r)!.ratings, null, 'comment');
    expect(subject).toBe('Feedback to review (3/5 with a comment): RA Vinyasa with Kadek');
    expect(body).toContain('gave a 3 out of 5 and wrote a comment');
    expect(body).toContain('It was too hot.');
  });
  it('names the guest, contact, ratings, comments and the people to talk to, with no em dash', () => {
    const r = rec({ feeling: 4, teacher: 1, teaching: 2, reception: 5 }, { anything_else: 'The class started late.' });
    const { subject, body } = buildAlertEmail(r, findLowRatings(r.answers.ratings), { firstName: 'Anna', lastName: 'Davies', email: 'anna@example.com', phone: '+62 811 000' });
    expect(subject).toBe('Low feedback (1/5): RA Vinyasa with Kadek');
    expect(body).toContain('Guest: Anna Davies');
    expect(body).toContain('anna@example.com');
    expect(body).toContain('The class started late.');
    expect(body).toContain('Speak with the people named, privately and fairly: Kadek (teacher)');
    expect(body).toContain('complimentary class');
    expect(body).not.toContain('\u2014');
  });
  it('still works when the guest contact is not found', () => {
    const r = rec({ team: 2 });
    const { body } = buildAlertEmail(r, findLowRatings(r.answers.ratings), null);
    expect(body).toContain('Email: not found');
    expect(body).toContain('the RA team');
  });
});

describe('handleLowFeedback', () => {
  it('does nothing when the switch is off, even for a 1', async () => {
    const calls = stubNet();
    await handleLowFeedback(env(), rec({ teacher: 1 }));
    expect(calls).toHaveLength(0);
  });
  it('log mode makes no calls', async () => {
    const calls = stubNet();
    await handleLowFeedback(env({ LOW_FEEDBACK_ALERT: 'log' }), rec({ teacher: 1 }));
    expect(calls).toHaveLength(0);
  });
  it('does nothing for a 3 without a comment', async () => {
    const calls = stubNet();
    await handleLowFeedback(env({ LOW_FEEDBACK_ALERT: 'true' }), rec({ teacher: 3, class: 5 }));
    expect(calls).toHaveLength(0);
  });
  it('alerts for a 3 with a comment and marks the event kind', async () => {
    const calls = stubNet();
    await handleLowFeedback(env({ LOW_FEEDBACK_ALERT: 'true' }), rec({ teacher: 3, class: 5 }, { anything_else: 'The pace was too fast.' }));
    expect(calls.some((c) => c.url.startsWith('https://script.example'))).toBe(true);
    const a = calls.find((c) => c.url.includes('klaviyo.com'))!.body.data.attributes;
    expect(a.properties.alert_kind).toBe('comment');
    expect(a.properties.lowest_rating).toBe(3);
  });
  it('email mode sends the email only, with the contact from Momence', async () => {
    const calls = stubNet();
    const e = env({ LOW_FEEDBACK_ALERT: 'email' });
    await handleLowFeedback(e, rec({ teacher: 1 }));
    const mail = calls.find((c) => c.url.startsWith('https://script.example'))!;
    expect(mail.body.alert.bookingId).toBe(77);
    expect(mail.body.key).toBe('k');
    expect(mail.body.alert.body).toContain('anna@example.com');
    expect(calls.some((c) => c.url.includes('klaviyo.com'))).toBe(false);
  });
  it('true mode also sends the Klaviyo event with ids, ratings and no comment text', async () => {
    const calls = stubNet();
    await handleLowFeedback(env({ LOW_FEEDBACK_ALERT: 'true' }), rec({ teacher: 2, studio: 1 }, { anything_else: 'private words' }));
    const k = calls.find((c) => c.url.includes('klaviyo.com'))!;
    const a = k.body.data.attributes;
    expect(a.metric.data.attributes.name).toBe('Low Feedback Alert');
    expect(a.unique_id).toBe('low_feedback:77');
    expect(a.properties.low_ratings).toEqual(['teacher:2', 'studio:1']);
    expect(a.properties.lowest_rating).toBe(1);
    expect(a.properties.has_comment).toBe(true);
    expect(JSON.stringify(a)).not.toContain('private words');
    expect(a.properties.$do_not_trigger_flows).toBeUndefined();
  });
  it('queues a retry when the script fails and does not send twice once it works', async () => {
    const e = env({ LOW_FEEDBACK_ALERT: 'email' });
    const r = rec({ teacher: 1 });
    await e.STATE.put('feedback:77', JSON.stringify(r));
    stubNet({ script: 'fail' });
    await handleLowFeedback(e, r);
    expect(await e.STATE.get('fblowpending:77')).toBe('1');
    const calls = stubNet({ script: 'ok' });
    expect(await flushPendingLowFeedback(e)).toEqual({ done: 1, failed: 0 });
    expect(await e.STATE.get('fblowpending:77')).toBeNull();
    await handleLowFeedback(e, r);
    expect(calls.filter((c) => c.url.startsWith('https://script.example'))).toHaveLength(1);
  });
  it('never throws and never logs a name, email or comment', async () => {
    const logged: string[] = [];
    for (const m of ['log', 'warn', 'error'] as const) vi.spyOn(console, m).mockImplementation((...a: any[]) => void logged.push(a.join(' ')));
    stubNet({ script: 'fail' });
    await handleLowFeedback(env({ LOW_FEEDBACK_ALERT: 'true' }), rec({ teacher: 1 }, { anything_else: 'secret comment' }));
    const all = logged.join('\n');
    expect(all).toContain('low_feedback');
    for (const bad of ['anna@example.com', 'Davies', 'secret comment', '+62 811']) expect(all).not.toContain(bad);
    vi.restoreAllMocks();
  });
});

describe('the form still thanks the guest when the alert path breaks', () => {
  it('returns the thank-you page for a 1 rating even if everything fails', async () => {
    const e = env({ LOW_FEEDBACK_ALERT: 'true' });
    vi.stubGlobal('fetch', async () => { throw new Error('network down'); });
    await saveMeta(e, 55, { firstName: 'Anna', sessionName: 'Class | RA Vinyasa', classType: 'vinyasa', teacherName: 'Kadek', sessionStart: '2026-12-23T01:00:00Z', sessionEnd: null });
    const url = await buildFeedbackUrl(e, { bookingId: 55, sessionId: 9, memberId: 1055 }, NOW);
    const token = new URL(url!).searchParams.get('t')!;
    const res = await handleFeedback(new Request('https://x/feedback', { method: 'POST', body: new URLSearchParams({ t: token, teacher: '1' }) }), e, NOW);
    expect(res.status).toBe(200);
    expect(await e.STATE.get('feedback:55')).not.toBeNull();
  });
});
