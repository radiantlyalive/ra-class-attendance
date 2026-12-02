import type { Env } from '../env';
import { log } from '../lib/log';
import { signFeedbackToken, verifyFeedbackToken } from '../lib/token';
import { formPage, invalidPage, thanksPage } from './page';
import { readAnswers } from './questions';
import { writeOrQueue } from './sheets';
import { hasSubmitted, loadMeta, saveRecord, type FeedbackMeta } from './store';

/** How long a link works after the class ends. */
export const FEEDBACK_LINK_DAYS = 14;

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex, nofollow',
};
const html = (body: string, status = 200) => new Response(body, { status, headers: HEADERS });

/** Builds the private link for one booking, or null when the feature is not configured. */
export async function buildFeedbackUrl(
  env: Env,
  ids: { bookingId: number; sessionId: number; memberId: number },
  sessionEndMs: number,
): Promise<string | null> {
  if (!env.FEEDBACK_SIGNING_SECRET || !env.FEEDBACK_BASE_URL) return null;
  const expiry = Math.floor(sessionEndMs / 1000) + FEEDBACK_LINK_DAYS * 86400;
  const token = await signFeedbackToken(env.FEEDBACK_SIGNING_SECRET, { b: ids.bookingId, s: ids.sessionId, m: ids.memberId, x: expiry });
  return `${env.FEEDBACK_BASE_URL.replace(/\/+$/, '')}/feedback?t=${token}`;
}

export async function handleFeedback(request: Request, env: Env, nowMs: number = Date.now()): Promise<Response> {
  if (!env.FEEDBACK_SIGNING_SECRET) return html(invalidPage(), 404);

  if (request.method === 'GET') {
    const token = new URL(request.url).searchParams.get('t') ?? '';
    const p = await verifyFeedbackToken(env.FEEDBACK_SIGNING_SECRET, token, nowMs);
    if (!p) return html(invalidPage(), 400);
    const meta = await loadMeta(env, p.b);
    if (await hasSubmitted(env, p.b)) return html(thanksPage(meta?.firstName ?? null, true));
    return html(formPage({ token, firstName: meta?.firstName ?? null, sessionName: meta?.sessionName ?? 'your class' }));
  }

  if (request.method === 'POST') {
    const form = await request.formData();
    const token = String(form.get('t') ?? '');
    const p = await verifyFeedbackToken(env.FEEDBACK_SIGNING_SECRET, token, nowMs);
    if (!p) return html(invalidPage(), 400);
    const meta = await loadMeta(env, p.b);
    if (await hasSubmitted(env, p.b)) return html(thanksPage(meta?.firstName ?? null, true));
    const answers = readAnswers(form);
    if (!answers) {
      return html(formPage({ token, firstName: meta?.firstName ?? null, sessionName: meta?.sessionName ?? 'your class', error: 'Please answer at least one question.' }), 400);
    }
    const base: FeedbackMeta = meta ?? { firstName: null, sessionName: 'unknown', classType: 'unknown', teacherName: null, sessionStart: '', sessionEnd: null };
    const record = { ...base, bookingId: p.b, sessionId: p.s, memberId: p.m, submittedAt: new Date(nowMs).toISOString(), answers };
    await saveRecord(env, record);
    await writeOrQueue(env, record); // KV is the source of truth; a failed sheet write is retried by the cron
    log('info', 'feedback_submitted', { bookingId: p.b, sessionId: p.s, memberId: p.m, rated: Object.keys(answers.ratings).length });
    return html(thanksPage(base.firstName));
  }

  return new Response('method not allowed', { status: 405 });
}
