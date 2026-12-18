import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { noteBooking, paymentExtra, recordPayment, resolvePayment } from '../src/handlers/paymentprops';
import type { PaymentInfo, SessionInfo } from '../src/momence/shape';

/** In-memory KV with metadata and prefix listing, like the real one. */
function env(propsOn = true): Env {
  const store = new Map<string, { v: string; meta?: unknown }>();
  return {
    PAYMENT_PROPS: propsOn ? 'true' : 'false',
    STATE: {
      get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!.v) : store.get(k)!.v) : null),
      put: async (k: string, v: string, o?: { metadata?: unknown }) => void store.set(k, { v, meta: o?.metadata }),
      list: async ({ prefix }: { prefix: string }) => ({
        keys: [...store.entries()].filter(([k]) => k.startsWith(prefix)).map(([name, e]) => ({ name, metadata: e.meta })),
        list_complete: true,
      }),
    },
  } as unknown as Env;
}

const pay = (over: Partial<PaymentInfo> = {}): PaymentInfo => ({
  id: 1, memberId: 7, email: null, firstName: null, lastName: null, status: 'succeeded', currency: 'idr', paidInCurrency: 180000,
  priceExcludingVatInCurrency: 180000, vatAmountInCurrency: 0, purchaseType: 'session', paymentSource: 'pos', itemNames: ['Class | RA Vinyasa'],
  itemTypes: ['session'], paymentMethods: ['stripe'], sessionIds: [], targetMemberIds: [7], itemCount: 1, sessionItems: [], refunded: false, createdAt: 't', ...over,
});
const sess = (id: number): SessionInfo => ({ id, name: 'Class | RA Vinyasa', type: 'fitness', startsAt: '', endsAt: null, teacherName: null, locationName: null });
const T0 = 1_800_000_000_000;

describe('pairing payments with bookings later', () => {
  it('pairs when the booking is processed before its payment (the race seen in production)', async () => {
    const e = env();
    await noteBooking(e, 7, 99, T0);
    expect(await paymentExtra(e, sess(99), 7)).toMatchObject({ payment_type: 'unknown' }); // payment not saved yet
    await recordPayment(e, pay(), T0 + 300);
    expect(await paymentExtra(e, sess(99), 7)).toMatchObject({ payment_type: 'paid', payment_method: 'card', amount_paid: 180000 });
  });

  it('pairs when the payment is processed first', async () => {
    const e = env();
    await recordPayment(e, pay({ paymentMethods: ['membership'], paidInCurrency: 0 }), T0);
    await noteBooking(e, 7, 99, T0 + 200);
    expect(await paymentExtra(e, sess(99), 7)).toMatchObject({ payment_type: 'paid', payment_method: 'membership', amount_paid: 0 });
  });

  it('never lets a booking take another booking\'s payment', async () => {
    const e = env();
    // Booking 1 and its payment, then 72 seconds later booking 2 and its payment, saved in the unlucky order.
    await recordPayment(e, pay({ id: 1, paymentMethods: ['stripe'] }), T0 + 100);
    await noteBooking(e, 7, 100, T0);
    await noteBooking(e, 7, 101, T0 + 72_000);
    await recordPayment(e, pay({ id: 2, paymentMethods: ['cash'], paidInCurrency: 100000 }), T0 + 72_100);
    expect(await paymentExtra(e, sess(100), 7)).toMatchObject({ payment_method: 'card', amount_paid: 180000 });
    expect(await paymentExtra(e, sess(101), 7)).toMatchObject({ payment_method: 'cash_or_other', amount_paid: 100000 });
  });

  it('uses each payment once: with one payment for two bookings, the closer booking gets it and the other stays unknown', async () => {
    const e = env();
    await noteBooking(e, 7, 100, T0);
    await noteBooking(e, 7, 101, T0 + 60_000);
    await recordPayment(e, pay(), T0 + 61_000);
    expect(await resolvePayment(e, 7, 101)).not.toBeNull();
    expect(await resolvePayment(e, 7, 100)).toBeNull();
  });

  it('never guesses: no payment in the window, another member, or only a product', async () => {
    const e = env();
    await noteBooking(e, 7, 99, T0);
    await recordPayment(e, pay(), T0 + 300_000); // too far in time
    await recordPayment(e, pay({ id: 3, targetMemberIds: [8] }), T0 + 100);
    await recordPayment(e, pay({ id: 4, itemTypes: ['product'] }), T0 + 100);
    await recordPayment(e, pay({ id: 5, itemCount: 3 }), T0 + 100);
    expect(await paymentExtra(e, sess(99), 7)).toMatchObject({ payment_type: 'unknown', payment_method: 'unknown' });
  });

  it('keeps the exact match when a payment names its session, and remembers a found pair', async () => {
    const e = env();
    await recordPayment(e, pay({ id: 9, sessionIds: [55], sessionItems: [{ sessionId: 55, targetMemberId: 7, unitPrice: 180000, unitTax: 0 }] }), T0);
    expect(await resolvePayment(e, 7, 55)).toMatchObject({ tx: 9 });
    await noteBooking(e, 7, 99, T0);
    await recordPayment(e, pay({ id: 2 }), T0 + 100);
    expect(await resolvePayment(e, 7, 99)).toMatchObject({ tx: 2 });
    expect(await e.STATE.get('pay:7:99')).not.toBeNull(); // cached for later events
  });

  it('adds nothing to events while PAYMENT_PROPS is off, but still pairs', async () => {
    const e = env(false);
    await noteBooking(e, 7, 99, T0);
    await recordPayment(e, pay(), T0 + 100);
    expect(await paymentExtra(e, sess(99), 7)).toEqual({});
    expect(await e.STATE.get('pay:7:99')).not.toBeNull();
  });
});
