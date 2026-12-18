import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { handleFeedback, buildFeedbackUrl } from '../src/feedback/handler';
import { FEEDBACK_HEADERS, flushPendingFeedback, rowFor } from '../src/feedback/sheets';
import { RATINGS, OPEN } from '../src/feedback/questions';

const NOW = Date.parse('2026-12-02T06:00:00Z');

async function serviceAccountJson(): Promise<string> {
  const kp = (await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign'])) as CryptoKeyPair;
  const der = new Uint8Array((await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString('base64')}\n-----END PRIVATE KEY-----\n`;
  return JSON.stringify({ client_email: 'sa@proj.iam.gserviceaccount.com', private_key: pem });
}

function env(sa: string): Env {
  const store = new Map<string, string>();
  return {
    FEEDBACK_SIGNING_SECRET: 'sec', FEEDBACK_BASE_URL: 'https://w.example', GOOGLE_SERVICE_ACCOUNT_JSON: sa, GOOGLE_SHEET_ID: 'sheet1', GOOGLE_SHEET_TAB: 'Feedback',
    STATE: {
      get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
      put: async (k: string, v: string) => void store.set(k, v),
      delete: async (k: string) => void store.delete(k),
      list: async ({ prefix }: { prefix: string }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
    },
  } as unknown as Env;
}

afterEach(() => vi.unstubAllGlobals());

function stubGoogle(appendStatus: number) {
  const calls: { url: string; body?: any }[] = [];
  vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('https://oauth2.googleapis.com/token')) { calls.push({ url }); return Response.json({ access_token: 'tok', expires_in: 3600 }); }
    calls.push({ url, body: JSON.parse(String(init?.body)) });
    return new Response('{}', { status: appendStatus });
  });
  return calls;
}

async function submit(e: Env) {
  const url = (await buildFeedbackUrl(e, { bookingId: 7, sessionId: 2, memberId: 3 }, NOW))!;
  const t = new URL(url).searchParams.get('t')!;
  return handleFeedback(new Request('https://x/feedback', { method: 'POST', body: new URLSearchParams({ t, feeling: '5', anything_else: '=SUM(A1)' }) }), e, NOW);
}

describe('feedback sheet', () => {
  it('headers and row have the same columns', () => {
    expect(FEEDBACK_HEADERS).toHaveLength(9 + RATINGS.length + OPEN.length);
    const row = rowFor({ bookingId: 1, sessionId: 2, memberId: 3, firstName: 'A', sessionName: 'C', classType: 'class', teacherName: null, sessionStart: '2026-12-02T03:00:00Z', sessionEnd: null, submittedAt: '2026-12-02T06:00:00Z', answers: { ratings: { feeling: 4 }, text: {} } });
    expect(row).toHaveLength(FEEDBACK_HEADERS.length);
    expect(row[0]).toBe('2026-12-02T14:00:00+08:00');
  });

  it('appends a row on submit using RAW values, and marks it done', async () => {
    const e = env(await serviceAccountJson());
    const calls = stubGoogle(200);
    expect((await submit(e)).status).toBe(200);
    const append = calls.find((c) => c.url.includes('sheets.googleapis.com'))!;
    expect(append.url).toContain('/spreadsheets/sheet1/values/Feedback!A1');
    expect(append.url).toContain('valueInputOption=RAW');
    expect(append.body.values[0][1]).toBe(7);
    expect(append.body.values[0]).toContain('=SUM(A1)');
    expect(await (e.STATE as any).get('fbsheet:7')).toBe('1');
    expect(await (e.STATE as any).get('fbpending:7')).toBeNull();
  });

  it('keeps the record and queues a retry when Google fails, then the cron writes it once', async () => {
    const e = env(await serviceAccountJson());
    stubGoogle(500);
    expect((await submit(e)).status).toBe(200);
    expect(await (e.STATE as any).get('feedback:7')).not.toBeNull();
    expect(await (e.STATE as any).get('fbpending:7')).toBe('1');
    expect(await flushPendingFeedback(e)).toEqual({ written: 0, failed: 1 });

    const calls = stubGoogle(200);
    expect(await flushPendingFeedback(e)).toEqual({ written: 1, failed: 0 });
    expect(calls.filter((c) => c.url.includes('sheets.googleapis.com'))).toHaveLength(1);
    expect(await (e.STATE as any).get('fbpending:7')).toBeNull();
    expect(await flushPendingFeedback(e)).toEqual({ written: 0, failed: 0 });
  });

  it('does nothing when the sheet is not configured', async () => {
    const e = { ...env('x'), GOOGLE_SERVICE_ACCOUNT_JSON: undefined } as Env;
    const calls = stubGoogle(200);
    expect((await submit(e)).status).toBe(200);
    expect(calls).toHaveLength(0);
  });
});


describe('feedback sheet through the Apps Script web app', () => {
  const hook = async (): Promise<Env> => ({ ...env(await serviceAccountJson()), GOOGLE_SERVICE_ACCOUNT_JSON: undefined, GOOGLE_SHEET_ID: undefined, SHEET_WEBHOOK_URL: 'https://script.example/exec', SHEET_WEBHOOK_KEY: 'pw' }) as Env;

  function stubHook(answer: { status?: number; body: unknown }) {
    const calls: { url: string; body: any }[] = [];
    vi.stubGlobal('fetch', async (input: any, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
    });
    return calls;
  }

  it('posts one row with the shared key and marks it written', async () => {
    const e = await hook();
    const calls = stubHook({ body: { ok: true, added: 1 } });
    expect((await submit(e)).status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://script.example/exec');
    expect(calls[0].body.key).toBe('pw');
    expect(calls[0].body.values[0][1]).toBe(7);
    expect(await (e.STATE as any).get('fbsheet:7')).toBe('1');
    expect(await (e.STATE as any).get('fbpending:7')).toBeNull();
  });

  it('queues a retry when the script refuses or Google fails, and the cron writes it once', async () => {
    const e = await hook();
    stubHook({ body: { ok: false, error: 'unauthorized' } });
    expect((await submit(e)).status).toBe(200);
    expect(await (e.STATE as any).get('feedback:7')).not.toBeNull();
    expect(await (e.STATE as any).get('fbpending:7')).toBe('1');
    expect(await flushPendingFeedback(e)).toEqual({ written: 0, failed: 1 });

    const calls = stubHook({ body: { ok: true, added: 1 } });
    expect(await flushPendingFeedback(e)).toEqual({ written: 1, failed: 0 });
    expect(calls).toHaveLength(1);
    expect(await (e.STATE as any).get('fbpending:7')).toBeNull();
    stubHook({ status: 500, body: {} });
    expect(await flushPendingFeedback(e)).toEqual({ written: 0, failed: 0 });
  });

  it('is preferred over the Google key and needs both secrets', async () => {
    const e = { ...(await hook()), SHEET_WEBHOOK_KEY: undefined } as Env;
    const calls = stubGoogle(200);
    expect((await submit(e)).status).toBe(200);
    expect(calls).toHaveLength(0); // neither transport is configured
  });
});
