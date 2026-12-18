import type { Env } from '../env';
import { isTrue } from '../env';
import { log } from '../lib/log';
import { normalizeMethod, paymentProps, type StoredPayment } from '../lib/payment';
import type { PaymentInfo, SessionInfo } from '../momence/shape';

const PAY_TTL_SECONDS = 90 * 24 * 3600;
/** Real data (2026-12): a session payment names no session, holds one item, and arrives within a second or two of its booking. */
const MATCH_WINDOW_MS = 120_000;

const key = (memberId: number, sessionId: number): string => `pay:${memberId}:${sessionId}`;
const bookKey = (memberId: number, sessionId: number): string => `book:${memberId}:${sessionId}`;
const bookPrefix = (memberId: number): string => `book:${memberId}:`;
const payTxKey = (memberId: number, tx: number): string => `paytx:${memberId}:${tx}`;
const payTxPrefix = (memberId: number): string => `paytx:${memberId}:`;

/** Remember a succeeded payment. Payments that name a session are stored for it; the others by member, to be paired with a booking later. */
export async function recordPayment(env: Env, pay: PaymentInfo, nowMs: number = Date.now()): Promise<number> {
  if (pay.status !== 'succeeded') return 0;
  const methods = [...new Set(pay.paymentMethods.map(normalizeMethod))];
  let n = 0;
  for (const it of pay.sessionItems) {
    const stored: StoredPayment = {
      methods,
      amount: pay.itemCount === 1 ? pay.paidInCurrency : null,
      currency: pay.currency,
      price: it.unitPrice,
      tx: pay.id,
    };
    await env.STATE.put(key(it.targetMemberId, it.sessionId), JSON.stringify(stored), { expirationTtl: PAY_TTL_SECONDS });
    n++;
  }
  if (n === 0 && pay.itemTypes.includes('session') && pay.itemCount === 1 && pay.targetMemberIds.length === 1) {
    const stored: StoredPayment = { methods, amount: pay.paidInCurrency, currency: pay.currency, price: pay.sessionItems[0]?.unitPrice ?? null, tx: pay.id };
    // One key per payment, with the arrival time as metadata, so two webhooks handled at the same moment never overwrite each other.
    await env.STATE.put(payTxKey(pay.targetMemberIds[0], pay.id), JSON.stringify(stored), { expirationTtl: PAY_TTL_SECONDS, metadata: { at: nowMs } });
  }
  return n;
}

/** Remember that a booking arrived, and when. Called on session-booked. One key per booking, for the same reason as payments. */
export async function noteBooking(env: Env, memberId: number, sessionId: number, nowMs: number = Date.now()): Promise<void> {
  await env.STATE.put(bookKey(memberId, sessionId), '1', { expirationTtl: PAY_TTL_SECONDS, metadata: { at: nowMs } });
}

interface Stamped {
  name: string;
  at: number;
}

async function listStamped(env: Env, prefix: string): Promise<Stamped[]> {
  const out: Stamped[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.STATE.list<{ at?: number }>({ prefix, cursor });
    for (const k of page.keys) if (typeof k.metadata?.at === 'number') out.push({ name: k.name, at: k.metadata.at });
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return out;
}

/**
 * The payment that belongs to this member's booking of this session, or null. Never guesses: no payment close enough in time means null.
 * Order of arrival does not matter, because this runs later (check-in, follow-up), when both sides are saved.
 * Bookings and payments of the member are paired greedily, closest in time first, each used once, so one booking never takes
 * another booking's payment. A found pair is remembered under pay:<member>:<session>.
 */
export async function resolvePayment(env: Env, memberId: number, sessionId: number): Promise<StoredPayment | null> {
  const exact = await env.STATE.get<StoredPayment>(key(memberId, sessionId), 'json');
  if (exact) return exact;
  const books = await listStamped(env, bookPrefix(memberId));
  const target = books.find((b) => b.name === bookKey(memberId, sessionId));
  if (!target) return null;
  const pays = await listStamped(env, payTxPrefix(memberId));
  if (pays.length === 0) return null;

  const pairs: { b: Stamped; p: Stamped; gap: number }[] = [];
  for (const b of books) for (const p of pays) if (Math.abs(b.at - p.at) <= MATCH_WINDOW_MS) pairs.push({ b, p, gap: Math.abs(b.at - p.at) });
  pairs.sort((x, y) => x.gap - y.gap || x.b.at - y.b.at || x.p.at - y.p.at);
  const usedB = new Set<string>();
  const usedP = new Set<string>();
  for (const { b, p, gap } of pairs) {
    if (usedB.has(b.name) || usedP.has(p.name)) continue;
    usedB.add(b.name);
    usedP.add(p.name);
    if (b.name !== target.name) continue;
    const stored = await env.STATE.get<StoredPayment>(p.name, 'json');
    if (!stored) return null;
    await env.STATE.put(key(memberId, sessionId), JSON.stringify(stored), { expirationTtl: PAY_TTL_SECONDS });
    log('info', 'payment_bound', { sessionId, memberId, tx: stored.tx, method: stored.methods.join('+'), gapMs: gap });
    return stored;
  }
  return null;
}

/** Extra event properties for a session event, or nothing while PAYMENT_PROPS is off. The pairing still runs, so it is logged and remembered. */
export async function paymentExtra(env: Env, session: SessionInfo, memberId: number): Promise<Record<string, unknown>> {
  const stored = await resolvePayment(env, memberId, session.id);
  if (!isTrue(env.PAYMENT_PROPS)) return {};
  return paymentProps(session.name, stored);
}
