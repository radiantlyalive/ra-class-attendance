import type { Env } from '../env';
import { isTrue } from '../env';
import { normalizeMethod, paymentProps, type StoredPayment } from '../lib/payment';
import type { PaymentInfo, SessionInfo } from '../momence/shape';

const PAY_TTL_SECONDS = 90 * 24 * 3600;
const key = (memberId: number, sessionId: number): string => `pay:${memberId}:${sessionId}`;

/** Remember a succeeded payment for each session booking it covers, so later events can say paid or free. */
export async function recordPayment(env: Env, pay: PaymentInfo): Promise<number> {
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
  return n;
}

/** Extra event properties for a session event, or nothing while PAYMENT_PROPS is off. */
export async function paymentExtra(env: Env, session: SessionInfo, memberId: number): Promise<Record<string, unknown>> {
  if (!isTrue(env.PAYMENT_PROPS)) return {};
  const stored = await env.STATE.get<StoredPayment>(key(memberId, session.id), 'json');
  return paymentProps(session.name, stored);
}
