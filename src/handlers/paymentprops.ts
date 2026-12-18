import type { Env } from '../env';
import { isTrue } from '../env';
import { normalizeMethod, paymentProps, type StoredPayment } from '../lib/payment';
import { log } from '../lib/log';
import type { PaymentInfo, SessionInfo } from '../momence/shape';

const PAY_TTL_SECONDS = 90 * 24 * 3600;
const key = (memberId: number, sessionId: number): string => `pay:${memberId}:${sessionId}`;
const recentKey = (memberId: number): string => `payrecent:${memberId}`;
/** Real data (2026-12): session payments carry no session id, one item each, and arrive within about a second of the booking. */
const RECENT_TTL_SECONDS = 600;
const BIND_WINDOW_MS = 120_000;
const MAX_RECENT = 5;

interface RecentPayment {
  at: number;
  stored: StoredPayment;
}

/** Remember a succeeded payment for each session booking it covers, so later events can say paid or free. */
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
  // Payments that name no session: keep them briefly by member, so the booking that follows can claim one.
  const hasSession = pay.itemTypes.includes('session');
  if (n === 0 && hasSession && pay.itemCount === 1 && pay.targetMemberIds.length === 1) {
    const memberId = pay.targetMemberIds[0];
    const list = ((await env.STATE.get<RecentPayment[]>(recentKey(memberId), 'json')) ?? []).filter((r) => nowMs - r.at <= BIND_WINDOW_MS);
    list.push({ at: nowMs, stored: { methods, amount: pay.paidInCurrency, currency: pay.currency, price: pay.sessionItems[0]?.unitPrice ?? null, tx: pay.id } });
    await env.STATE.put(recentKey(memberId), JSON.stringify(list.slice(-MAX_RECENT)), { expirationTtl: RECENT_TTL_SECONDS });
  }
  return n;
}

/**
 * Called on session-booked. If no payment is remembered for this member and session yet, claim the member's most recent
 * unclaimed session payment from the last two minutes and remember it for this booking (later events read it).
 * Returns true when a payment was bound. Never guesses: no recent payment means no binding, so the type stays unknown.
 */
export async function bindRecentPayment(env: Env, memberId: number, sessionId: number, nowMs: number = Date.now()): Promise<boolean> {
  if (await env.STATE.get(key(memberId, sessionId))) return false;
  const list = ((await env.STATE.get<RecentPayment[]>(recentKey(memberId), 'json')) ?? []).filter((r) => nowMs - r.at <= BIND_WINDOW_MS);
  if (list.length === 0) return false;
  list.sort((a, b) => b.at - a.at);
  const [hit, ...rest] = list; // the newest payment is the closest in time to this booking
  await env.STATE.put(key(memberId, sessionId), JSON.stringify(hit.stored), { expirationTtl: PAY_TTL_SECONDS });
  await env.STATE.put(recentKey(memberId), JSON.stringify(rest), { expirationTtl: RECENT_TTL_SECONDS });
  log('info', 'payment_bound', { sessionId, memberId, tx: hit.stored.tx, method: hit.stored.methods.join('+'), ageMs: nowMs - hit.at });
  return true;
}

/** Extra event properties for a session event, or nothing while PAYMENT_PROPS is off. */
export async function paymentExtra(env: Env, session: SessionInfo, memberId: number): Promise<Record<string, unknown>> {
  if (!isTrue(env.PAYMENT_PROPS)) return {};
  const stored = await env.STATE.get<StoredPayment>(key(memberId, session.id), 'json');
  return paymentProps(session.name, stored);
}
