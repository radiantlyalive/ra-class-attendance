import type { Env } from '../env';
import { log } from '../lib/log';
import { toBaliIso } from '../lib/text';
import { OPEN, RATINGS } from './questions';
import type { FeedbackRecord } from './store';

// Writes feedback rows to the Google Sheet. Two ways, the first one that is configured wins:
// 1. Apps Script web app (no key needed): secrets SHEET_WEBHOOK_URL and SHEET_WEBHOOK_KEY. The script is in apps-script/Code.gs
//    and docs/SHEET_APPS_SCRIPT.md. It adds the row and ignores a booking id that is already in the sheet.
// 2. Sheets API with a service account: secrets GOOGLE_SERVICE_ACCOUNT_JSON and GOOGLE_SHEET_ID, optional var GOOGLE_SHEET_TAB.
//    Blocked in this organisation by Google policy, kept for other setups.
// Never logs answers or names.

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const TOKEN_KEY = 'google:token';
const enc = new TextEncoder();

/** Row 1 of the sheet. Must match rowFor(). */
export const FEEDBACK_HEADERS = [
  'submitted_at_bali', 'booking_id', 'session_id', 'member_id', 'first_name', 'class_name', 'class_type', 'teacher', 'class_start_bali',
  ...RATINGS.map((q) => `rating_${q.key}`),
  ...OPEN.map((q) => `text_${q.key}`),
];

export function rowFor(r: FeedbackRecord): (string | number)[] {
  return [
    toBaliIso(r.submittedAt), r.bookingId, r.sessionId, r.memberId, r.firstName ?? '', r.sessionName, r.classType, r.teacherName ?? '',
    r.sessionStart ? toBaliIso(r.sessionStart) : '',
    ...RATINGS.map((q) => r.answers.ratings[q.key] ?? ''),
    ...OPEN.map((q) => r.answers.text[q.key] ?? ''),
  ];
}

const webhookConfigured = (env: Env): boolean => Boolean(env.SHEET_WEBHOOK_URL && env.SHEET_WEBHOOK_KEY);

export function sheetsConfigured(env: Env): boolean {
  return webhookConfigured(env) || Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON && env.GOOGLE_SHEET_ID);
}

/** Apps Script web app. The script answers {"ok":true,...} after a redirect, which fetch follows. The key travels in the body. */
async function appendViaWebhook(env: Env, record: FeedbackRecord): Promise<void> {
  const res = await fetch(env.SHEET_WEBHOOK_URL!, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key: env.SHEET_WEBHOOK_KEY, values: [rowFor(record)] }),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`sheet_webhook_${res.status}`);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  // The script's own reason (for example "unauthorized" or "tab not found") is safe to log: it holds no guest data.
  if (!body?.ok) throw new Error(`sheet_webhook_rejected:${String(body?.error ?? 'no_json_reply').slice(0, 60)}`);
}

const b64url = (bytes: Uint8Array | string): string => {
  const arr = typeof bytes === 'string' ? enc.encode(bytes) : bytes;
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

async function accessToken(env: Env, nowMs: number): Promise<string> {
  const cached = (await env.STATE.get(TOKEN_KEY, 'json')) as { token: string; expiresAt: number } | null;
  if (cached && cached.expiresAt > nowMs + 60_000) return cached.token;

  const key = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON!) as { client_email: string; private_key: string };
  const pem = key.private_key.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const rsa = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const iat = Math.floor(nowMs / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ iss: key.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 }))}`;
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', rsa, enc.encode(unsigned)));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error(`google_token_${res.status}`);
  const body = (await res.json()) as { access_token: string; expires_in: number };
  await env.STATE.put(TOKEN_KEY, JSON.stringify({ token: body.access_token, expiresAt: nowMs + body.expires_in * 1000 }), { expirationTtl: 3000 });
  return body.access_token;
}

/** Appends one row. Throws on failure so the caller can queue a retry. */
export async function appendFeedbackRow(env: Env, record: FeedbackRecord, nowMs: number = Date.now()): Promise<void> {
  if (webhookConfigured(env)) return appendViaWebhook(env, record);
  const token = await accessToken(env, nowMs);
  const tab = env.GOOGLE_SHEET_TAB || 'Feedback';
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(env.GOOGLE_SHEET_ID!)}/values/${encodeURIComponent(`${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ values: [rowFor(record)] }),
  });
  if (!res.ok) throw new Error(`sheets_append_${res.status}`);
}

const pendingKey = (id: number) => `fbpending:${id}`;
const doneKey = (id: number) => `fbsheet:${id}`;

/** Tries to write a new record to the sheet. On failure the booking is queued for the cron retry. */
export async function writeOrQueue(env: Env, record: FeedbackRecord): Promise<void> {
  if (!sheetsConfigured(env)) return;
  try {
    await appendFeedbackRow(env, record);
    await env.STATE.put(doneKey(record.bookingId), '1');
  } catch (e) {
    log('error', 'feedback_sheet_failed', { bookingId: record.bookingId, error: e instanceof Error ? e.message : 'unknown' });
    await env.STATE.put(pendingKey(record.bookingId), '1');
  }
}

/** Cron: retry queued rows. A row already marked done is never written twice. */
export async function flushPendingFeedback(env: Env): Promise<{ written: number; failed: number }> {
  const out = { written: 0, failed: 0 };
  if (!sheetsConfigured(env)) return out;
  const { keys } = await env.STATE.list({ prefix: 'fbpending:', limit: 50 });
  for (const k of keys) {
    const id = Number(k.name.slice('fbpending:'.length));
    try {
      if (!(await env.STATE.get(doneKey(id)))) {
        const rec = (await env.STATE.get(`feedback:${id}`, 'json')) as FeedbackRecord | null;
        if (rec) await appendFeedbackRow(env, rec);
        await env.STATE.put(doneKey(id), '1');
      }
      await env.STATE.delete(k.name);
      out.written++;
    } catch (e) {
      out.failed++;
      log('error', 'feedback_sheet_retry_failed', { bookingId: id, error: e instanceof Error ? e.message : 'unknown' });
    }
  }
  if (out.written || out.failed) log('info', 'feedback_sheet_flush', out);
  return out;
}
