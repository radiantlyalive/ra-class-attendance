import type { Env } from '../env';
import { log } from '../lib/log';
import { signFeedbackToken, verifyFeedbackToken } from '../lib/token';
import { formPage, invalidPage, thanksPage } from './page';
import { handleLowFeedback } from './lowscore';
import { readAnswers } from './questions';
import { writeOrQueue } from './sheets';
import { hasSubmitted, loadMeta, saveMeta, saveRecord, type FeedbackMeta } from './store';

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
    const params = new URL(request.url).searchParams;
    const token = params.get('t') ?? '';
    const r = Number(params.get('r'));
    const preRating = Number.isInteger(r) && r >= 1 && r <= 5 ? r : undefined;
    const p = await verifyFeedbackToken(env.FEEDBACK_SIGNING_SECRET, token, nowMs);
    if (!p) return html(invalidPage(), 400);
    const meta = await loadMeta(env, p.b);
    const already = await hasSubmitted(env, p.b);
    // Ids and the tapped number only: lets us count guests who open the form (or tap a rating) and never send. No token, name or email.
    log('info', 'feedback_opened', { bookingId: p.b, sessionId: p.s, memberId: p.m, rating: preRating ?? null, alreadyAnswered: already });
    if (already) return html(thanksPage(meta?.firstName ?? null, true));
    return html(formPage({ preRating, token, firstName: meta?.firstName ?? null, sessionName: meta?.sessionName ?? 'your class', teacherName: meta?.teacherName ?? null, sessionStart: meta?.sessionStart ?? null }));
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
      return html(formPage({ token, firstName: meta?.firstName ?? null, sessionName: meta?.sessionName ?? 'your class', teacherName: meta?.teacherName ?? null, sessionStart: meta?.sessionStart ?? null, error: 'Please answer at least one question.' }), 400);
    }
    const base: FeedbackMeta = meta ?? { firstName: null, sessionName: 'unknown', classType: 'unknown', teacherName: null, sessionStart: '', sessionEnd: null };
    const record = { ...base, bookingId: p.b, sessionId: p.s, memberId: p.m, submittedAt: new Date(nowMs).toISOString(), answers };
    await saveRecord(env, record);
    await writeOrQueue(env, record); // KV is the source of truth; a failed sheet write is retried by the cron
    await handleLowFeedback(env, record); // alert Viva on any rating of 1 or 2 (off unless LOW_FEEDBACK_ALERT is set); never throws
    log('info', 'feedback_submitted', { bookingId: p.b, sessionId: p.s, memberId: p.m, rated: Object.keys(answers.ratings).length });
    return html(thanksPage(base.firstName));
  }

  return new Response('method not allowed', { status: 405 });
}

function sameText(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/**
 * Test helper: GET /feedback/test-link?key=<FEEDBACK_ADMIN_SECRET> makes a link for a fake booking and redirects to the form.
 * Off (404) unless FEEDBACK_ADMIN_SECRET is set. Delete that secret after testing. The record is labelled TEST so it is easy to filter out.
 */
export async function handleTestLink(request: Request, env: Env, nowMs: number = Date.now()): Promise<Response> {
  const key = new URL(request.url).searchParams.get('key') ?? '';
  if (request.method !== 'GET' || !env.FEEDBACK_ADMIN_SECRET || !env.FEEDBACK_SIGNING_SECRET) return new Response('not found', { status: 404 });
  if (!sameText(key, env.FEEDBACK_ADMIN_SECRET)) return new Response('not found', { status: 404 });
  const bookingId = 9_000_000_000 + Math.floor(Math.random() * 1_000_000);
  await saveMeta(env, bookingId, { firstName: 'Test', sessionName: 'TEST class (not a real booking)', classType: 'test', teacherName: 'Test teacher', sessionStart: new Date(nowMs).toISOString(), sessionEnd: null });
  const url = await buildFeedbackUrl(env, { bookingId, sessionId: 0, memberId: 0 }, nowMs);
  log('info', 'feedback_test_link', { bookingId });
  return new Response(null, { status: 302, headers: { location: url!, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
}
