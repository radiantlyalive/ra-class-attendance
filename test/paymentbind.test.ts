import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { bindRecentPayment, paymentExtra, recordPayment } from '../src/handlers/paymentprops';
import type { PaymentInfo, SessionInfo } from '../src/momence/shape';

function env(propsOn = true): Env {
  const store = new Map<string, string>();
  return {
    PAYMENT_PROPS: propsOn ? 'true' : 'false',
    STATE: {
      get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
      put: async (k: string, v: string) => void store.set(k, v),
    },
  } as unknown as Env;
}

const pay = (over: Partial<PaymentInfo> = {}): PaymentInfo => ({
  id: 1, memberId: 7, email: null, firstName: null, lastName: null, status: 'succeeded', currency: 'idr', paidInCurrency: 180000,
  priceExcludingVatInCurrency: 180000, vatAmountInCurrency: 0, purchaseType: 'session', paymentSource: 'pos', itemNames: ['Class | RA Vinyasa'],
  itemTypes: ['session'], paymentMethods: ['stripe'], sessionIds: [], targetMemberIds: [7], itemCount: 1, sessionItems: [], refunded: false, createdAt: 't', ...over,
});
const session: SessionInfo = { id: 99, name: 'Class | RA Vinyasa', type: 'fitness', startsAt: '', endsAt: null, teacherName: null, locationName: null };
const T0 = 1_800_000_000_000;

describe('payments that name no session', () => {
  it('binds a payment to the booking that follows within two minutes', async () => {
    const e = env();
    await recordPayment(e, pay(), T0);
    expect(await bindRecentPayment(e, 7, 99, T0 + 1_000)).toBe(true);
    expect(await paymentExtra(e, session, 7)).toMatchObject({ payment_type: 'paid', payment_method: 'card', amount_paid: 180000 });
  });
  it('binds a membership payment as paid with amount zero', async () => {
    const e = env();
    await recordPayment(e, pay({ paymentMethods: ['membership'], paidInCurrency: 0 }), T0);
    await bindRecentPayment(e, 7, 99, T0 + 500);
    expect(await paymentExtra(e, session, 7)).toMatchObject({ payment_type: 'paid', payment_method: 'membership', amount_paid: 0 });
  });
  it('does not bind an old payment, nor a payment of another member, and never guesses free', async () => {
    const e = env();
    await recordPayment(e, pay(), T0);
    expect(await bindRecentPayment(e, 7, 99, T0 + 200_000)).toBe(false);
    expect(await bindRecentPayment(e, 8, 99, T0 + 1_000)).toBe(false);
    expect(await paymentExtra(e, session, 7)).toMatchObject({ payment_type: 'unknown' });
  });
  it('uses each payment once: two bookings, two payments', async () => {
    const e = env();
    await recordPayment(e, pay({ id: 1, paymentMethods: ['stripe'] }), T0);
    await recordPayment(e, pay({ id: 2, paymentMethods: ['cash'], paidInCurrency: 100000 }), T0 + 2_000);
    expect(await bindRecentPayment(e, 7, 99, T0 + 3_000)).toBe(true);
    expect(await bindRecentPayment(e, 7, 100, T0 + 4_000)).toBe(true);
    expect(await bindRecentPayment(e, 7, 101, T0 + 5_000)).toBe(false);
  });
  it('keeps the exact session match when the payment does name the session', async () => {
    const e = env();
    await recordPayment(e, pay({ sessionIds: [99], sessionItems: [{ sessionId: 99, targetMemberId: 7, unitPrice: 180000, unitTax: 0 }] }), T0);
    expect(await bindRecentPayment(e, 7, 99, T0 + 1_000)).toBe(false); // already remembered, nothing to claim
    expect(await paymentExtra(e, session, 7)).toMatchObject({ payment_type: 'paid' });
  });
  it('ignores multi-item or non-session payments', async () => {
    const e = env();
    await recordPayment(e, pay({ itemCount: 3 }), T0);
    await recordPayment(e, pay({ itemTypes: ['product'] }), T0);
    expect(await bindRecentPayment(e, 7, 99, T0 + 1_000)).toBe(false);
  });
});
