import { describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { buildFeedbackUrl, handleFeedback } from '../src/feedback/handler';
import { saveMeta } from '../src/feedback/store';
import { signFeedbackToken, verifyFeedbackToken } from '../src/lib/token';

const NOW = Date.parse('2026-12-02T06:00:00Z');

function env(): Env {
  const store = new Map<string, string>();
  return {
    FEEDBACK_SIGNING_SECRET: 'test-secret',
    FEEDBACK_BASE_URL: 'https://example.workers.dev/',
    STATE: {
      get: async (k: string, type?: string) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
      put: async (k: string, v: string) => void store.set(k, v),
    },
  } as unknown as Env;
}

const ids = { bookingId: 55, sessionId: 9, memberId: 1055 };
const tokenOf = (url: string) => new URL(url).searchParams.get('t')!;

async function submit(e: Env, token: string, fields: Record<string, string>) {
  const body = new URLSearchParams({ t: token, ...fields });
  return handleFeedback(new Request('https://x/feedback', { method: 'POST', body }), e, NOW);
}

describe('feedback token', () => {
  it('round trips and carries ids only', async () => {
    const t = await signFeedbackToken('s', { b: 1, s: 2, m: 3, x: 4102444800 });
    expect(await verifyFeedbackToken('s', t, NOW)).toEqual({ b: 1, s: 2, m: 3, x: 4102444800 });
  });
  it('rejects a wrong secret, a tampered payload and an expired token', async () => {
    const t = await signFeedbackToken('s', { b: 1, s: 2, m: 3, x: 4102444800 });
    expect(await verifyFeedbackToken('other', t, NOW)).toBeNull();
    const [body, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ b: 99, s: 2, m: 3, x: 4102444800 })).toString('base64url');
    expect(await verifyFeedbackToken('s', `${forged}.${sig}`, NOW)).toBeNull();
    expect(await verifyFeedbackToken('s', `${body}`, NOW)).toBeNull();
    const old = await signFeedbackToken('s', { b: 1, s: 2, m: 3, x: 1000 });
    expect(await verifyFeedbackToken('s', old, NOW)).toBeNull();
  });
});

describe('buildFeedbackUrl', () => {
  it('builds a link on the base url, expiring 14 days after the end', async () => {
    const e = env();
    const url = await buildFeedbackUrl(e, ids, NOW);
    expect(url!.startsWith('https://example.workers.dev/feedback?t=')).toBe(true);
    const p = await verifyFeedbackToken('test-secret', tokenOf(url!), NOW);
    expect(p).toMatchObject({ b: 55, s: 9, m: 1055, x: NOW / 1000 + 14 * 86400 });
  });
  it('returns null without a secret', async () => {
    expect(await buildFeedbackUrl({ ...env(), FEEDBACK_SIGNING_SECRET: undefined } as Env, ids, NOW)).toBeNull();
  });
});

describe('feedback form', () => {
  it('shows the form with first name and class, and rejects a bad link', async () => {
    const e = env();
    await saveMeta(e, 55, { firstName: 'Anna', sessionName: 'Class | Hatha', classType: 'class', teacherName: 'Niko K', sessionStart: '2026-12-02T01:00:00Z', sessionEnd: 'e' });
    const token = tokenOf((await buildFeedbackUrl(e, ids, NOW))!);
    const res = await handleFeedback(new Request(`https://x/feedback?t=${token}`), e, NOW);
    const html = await res.text();
    expect(res.status).toBe(200);
    expect(html).toContain('Anna');
    // Class name without the Momence prefix, teacher and Bali start time on the card, and in the questions.
    expect(html).toContain('<p class="cn">Hatha</p>');
    expect(html).toContain('with Niko K');
    expect(html).toContain('09:00');
    expect(html).toContain('How was Hatha?');
    expect(html).toContain('How was Niko K?');
    expect(html).toContain('What would you like to say to Niko K?');
    expect(html).not.toContain('Class | Hatha');
    expect(html).not.toContain('—');
    expect((await handleFeedback(new Request('https://x/feedback?t=bad'), e, NOW)).status).toBe(400);
  });

  it('stores one record per booking and shows thanks on a repeat', async () => {
    const e = env();
    await saveMeta(e, 55, { firstName: 'Anna', sessionName: 'Class | Hatha', classType: 'class', teacherName: 'Niko K', sessionStart: 's', sessionEnd: 'e' });
    const token = tokenOf((await buildFeedbackUrl(e, ids, NOW))!);
    const res = await submit(e, token, { feeling: '5', teacher: '4', teacher_message: 'Lovely', bogus: 'x', studio: '9' });
    expect(res.status).toBe(200);
    const rec = JSON.parse((await (e.STATE as any).get('feedback:55'))!);
    expect(rec).toMatchObject({ bookingId: 55, sessionId: 9, memberId: 1055, firstName: 'Anna', sessionName: 'Class | Hatha', classType: 'class' });
    expect(rec.answers).toEqual({ ratings: { feeling: 5, teacher: 4 }, text: { teacher_message: 'Lovely' } });
    expect(rec.email).toBeUndefined();

    const again = await submit(e, token, { feeling: '1' });
    expect(await again.text()).toContain('already');
    expect(JSON.parse((await (e.STATE as any).get('feedback:55'))!).answers.ratings.feeling).toBe(5);
  });

  it('refuses an empty submission and escapes text', async () => {
    const e = env();
    const token = tokenOf((await buildFeedbackUrl(e, ids, NOW))!);
    const res = await submit(e, token, {});
    expect(res.status).toBe(400);
    expect(await (e.STATE as any).get('feedback:55')).toBeNull();
    await saveMeta(e, 55, { firstName: '<b>x</b>', sessionName: 's', classType: 'class', teacherName: null, sessionStart: '', sessionEnd: null });
    const html = await (await handleFeedback(new Request(`https://x/feedback?t=${token}`), e, NOW)).text();
    expect(html).not.toContain('<b>x</b>');
  });

  it('is off without the secret', async () => {
    const res = await handleFeedback(new Request('https://x/feedback?t=a'), { ...env(), FEEDBACK_SIGNING_SECRET: undefined } as Env, NOW);
    expect(res.status).toBe(404);
  });
});

import { handleTestLink } from '../src/feedback/handler';

describe('test link', () => {
  const withAdmin = () => ({ ...env(), FEEDBACK_ADMIN_SECRET: 'adm' }) as Env;
  it('redirects to a working form only with the right key', async () => {
    const e = withAdmin();
    expect((await handleTestLink(new Request('https://x/feedback/test-link?key=nope'), e, NOW)).status).toBe(404);
    const res = await handleTestLink(new Request('https://x/feedback/test-link?key=adm'), e, NOW);
    expect(res.status).toBe(302);
    const loc = res.headers.get('location')!;
    expect(loc.startsWith('https://example.workers.dev/feedback?t=')).toBe(true);
    const page = await handleFeedback(new Request(loc), e, NOW);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain('TEST class');
  });
  it('is off without the admin secret', async () => {
    expect((await handleTestLink(new Request('https://x/feedback/test-link?key='), env(), NOW)).status).toBe(404);
  });
});

describe('form without a teacher', () => {
  it('falls back to "your teacher" and leaves the teacher line out', async () => {
    const e = env();
    await saveMeta(e, 55, { firstName: 'Anna', sessionName: 'Community | Monk Meditation', classType: 'community_event', teacherName: null, sessionStart: '', sessionEnd: null });
    const token = tokenOf((await buildFeedbackUrl(e, ids, NOW))!);
    const html = await (await handleFeedback(new Request(`https://x/feedback?t=${token}`), e, NOW)).text();
    expect(html).toContain('How was your teacher?');
    expect(html).toContain('How was Monk Meditation?');
    expect(html).not.toContain('with ');
  });
});

describe('one-tap rating link', () => {
  it('pre-selects the number, shows Send my rating, saves nothing on open, and saves on send', async () => {
    const e = env();
    await saveMeta(e, 55, { firstName: 'Anna', sessionName: 'Class | Hatha', classType: 'class', teacherName: 'Niko K', sessionStart: '2026-12-02T01:00:00Z', sessionEnd: 'e' });
    const token = tokenOf((await buildFeedbackUrl(e, ids, NOW))!);
    const open = await (await handleFeedback(new Request(`https://x/feedback?t=${token}&r=4`), e, NOW)).text();
    expect(open).toContain('Send my rating');
    expect(open).toContain('name="feeling" value="4" checked');
    expect(open.match(/ checked/g)?.length).toBe(1);
    // Opening the link twice (a scanner) records nothing.
    await handleFeedback(new Request(`https://x/feedback?t=${token}&r=4`), e, NOW);
    const again = await (await handleFeedback(new Request(`https://x/feedback?t=${token}`), e, NOW)).text();
    expect(again).not.toContain('Send my rating');
    expect(again).not.toContain(' checked');
    // Sending the pre-selected rating alone is a valid submission.
    const res = await submit(e, token, { feeling: '4' });
    expect(res.status).toBe(200);
    const after = await (await handleFeedback(new Request(`https://x/feedback?t=${token}&r=2`), e, NOW)).text();
    expect(after).toContain('Thank'); // already submitted
  });
  it('ignores a bad rating number', async () => {
    const e = env();
    const token = tokenOf((await buildFeedbackUrl(e, ids, NOW))!);
    for (const r of ['0', '6', 'x', '2.5', '']) {
      const html = await (await handleFeedback(new Request(`https://x/feedback?t=${token}&r=${r}`), e, NOW)).text();
      expect(html).not.toContain('Send my rating');
    }
  });
});

describe('feedback_opened log', () => {
  it('logs ids and the tapped number on a valid GET, and never the token or a name', async () => {
    const e = env();
    await saveMeta(e, 61, { firstName: 'Anna', sessionName: 'Class | RA Vinyasa', classType: 'vinyasa', teacherName: 'Kadek', sessionStart: '2026-12-02T01:00:00Z', sessionEnd: null });
    const url = await buildFeedbackUrl(e, { bookingId: 61, sessionId: 9, memberId: 1061 }, NOW);
    const token = tokenOf(url!);
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...a: any[]) => void lines.push(a.join(' ')));
    await handleFeedback(new Request(`https://x/feedback?t=${token}&r=4`), e, NOW);
    await handleFeedback(new Request(`https://x/feedback?t=${token}`), e, NOW);
    await handleFeedback(new Request('https://x/feedback?t=garbage&r=4'), e, NOW);
    spy.mockRestore();
    const opened = lines.filter((l) => l.includes('feedback_opened')).map((l) => JSON.parse(l));
    expect(opened).toHaveLength(2);
    expect(opened[0]).toMatchObject({ bookingId: 61, sessionId: 9, memberId: 1061, rating: 4, alreadyAnswered: false });
    expect(opened[1].rating).toBeNull();
    const all = lines.join('\n');
    expect(all).not.toContain(token);
    expect(all).not.toContain('Anna');
  });
});
