import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { buildFollowUpEvent, buildSessionEvent } from '../src/events';
import { paymentExtra, recordPayment } from '../src/handlers/paymentprops';
import { classifyClassType, isCommunity, isDonation } from '../src/lib/classify';
import { normalizeMethod, paymentProps, pickMethod } from '../src/lib/payment';
import type { HostSessionBookingDto, PaymentInfo, SessionInfo } from '../src/momence/shape';

describe('class_type from the session name', () => {
  const cases: [string, string, string][] = [
    ['Class | Hatha', 'fitness', 'class'],
    ['Class | Black Lotus Vinyasa', 'fitness', 'class'],
    ['Open shala for self practice', 'fitness', 'class'],
    ['Community | Monk Meditation and Mantra Chanting', 'special-event-new', 'community_event'],
    ['Community | Women\'s Circle Donation - Based', 'special-event-new', 'community_event'],
    ['Community | Vocal Sound Healing', 'special-event-new', 'sound_healing'],
    ['Class | Biomagnetism & Sound Healing', 'fitness', 'sound_healing'],
    ['Arm Balance & Inversion Workshop', 'special-event-new', 'workshop'],
    ['Workshop | Somatic Breath', 'special-event-new', 'workshop'],
    ['Community | Kirtan Night', 'special-event-new', 'kirtan'],
    ['Somatic Breath', 'special-event-new', 'event'],
    ['Private session with Niko', 'private', 'event'],
  ];
  it.each(cases)('%s (%s) is %s', (name, type, expected) => {
    expect(classifyClassType(name, type)).toBe(expected);
  });
  it('spots donation and community names', () => {
    expect(isDonation('Women\'s Circle Donation - Based')).toBe(true);
    expect(isDonation('Class | Hatha')).toBe(false);
    expect(isCommunity('Community | Monk Meditation')).toBe(true);
    expect(isCommunity('Class | Hatha')).toBe(false);
  });
});

describe('payment methods and payment_type', () => {
  it('maps Momence methods to the approved list', () => {
    expect(normalizeMethod('stripe')).toBe('card');
    expect(normalizeMethod('stripe-ideal')).toBe('card');
    expect(normalizeMethod('paypal')).toBe('card');
    expect(normalizeMethod('membership')).toBe('membership');
    expect(normalizeMethod('classpass')).toBe('classpass');
    expect(normalizeMethod('gift-card')).toBe('gift_card');
    expect(normalizeMethod('cash')).toBe('cash_or_other');
    expect(normalizeMethod('imported')).toBe('cash_or_other');
    expect(normalizeMethod('free')).toBe('free');
  });
  it('picks one method by priority', () => {
    expect(pickMethod(['membership', 'card'])).toBe('card');
    expect(pickMethod(['free'])).toBe('free');
    expect(pickMethod([])).toBe('unknown');
  });
  const stored = (methods: any[], amount: number | null = 100, price: number | null = 120) => ({ methods, amount, currency: 'IDR', price, tx: 1 });
  it('card payment is paid with the amount and class price', () => {
    expect(paymentProps('Class | Hatha', stored(['card']))).toEqual({ payment_type: 'paid', payment_method: 'card', amount_paid: 100, payment_currency: 'IDR', class_price: 120 });
  });
  it('membership credit is paid, method membership', () => {
    expect(paymentProps('Class | Hatha', stored(['membership'], 0, 0))).toMatchObject({ payment_type: 'paid', payment_method: 'membership', amount_paid: 0 });
  });
  it('ClassPass is paid, method classpass', () => {
    expect(paymentProps('Class | Hatha', stored(['classpass'], 0, null))).toMatchObject({ payment_type: 'paid', payment_method: 'classpass' });
  });
  it('a free method is free', () => {
    expect(paymentProps('Class | Hatha', stored(['free'], 0, 0))).toMatchObject({ payment_type: 'free', payment_method: 'free', amount_paid: 0 });
  });
  it('Community events are free and donation-based names are donation, whatever was paid', () => {
    expect(paymentProps('Community | Monk Meditation', null)).toMatchObject({ payment_type: 'free', payment_method: 'free', amount_paid: 0 });
    expect(paymentProps('Community | Women\'s Circle Donation - Based', null)).toMatchObject({ payment_type: 'donation' });
    expect(paymentProps('Community | Monk Meditation', stored(['card'], 50, null))).toMatchObject({ payment_type: 'free', payment_method: 'card', amount_paid: 50 });
  });
  it('never guesses free from a missing payment', () => {
    expect(paymentProps('Class | Hatha', null)).toEqual({ payment_type: 'unknown', payment_method: 'unknown' });
  });
  it('leaves out class_price when it is zero or unknown', () => {
    expect(paymentProps('Class | Hatha', stored(['card'], 100, 0))).not.toHaveProperty('class_price');
    expect(paymentProps('Class | Hatha', stored(['card'], 100, null))).not.toHaveProperty('class_price');
  });
});

function fakeKv() {
  const store = new Map<string, string>();
  return { store, get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null), put: async (k: string, v: string) => void store.set(k, v), list: async ({ prefix }: { prefix: string }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })), list_complete: true }) };
}
const pay = (over: Partial<PaymentInfo> = {}): PaymentInfo => ({
  id: 77, memberId: 5, email: 'a@b.co', firstName: 'A', lastName: 'B', status: 'succeeded', currency: 'IDR', paidInCurrency: 150000,
  priceExcludingVatInCurrency: 150000, vatAmountInCurrency: 0, purchaseType: 'session', paymentSource: 'checkout-pages',
  itemNames: ['Class | Hatha'], itemTypes: ['session'], paymentMethods: ['stripe'], sessionIds: [9], targetMemberIds: [5], itemCount: 1,
  sessionItems: [{ sessionId: 9, targetMemberId: 5, unitPrice: 150000, unitTax: 0 }], refunded: false, createdAt: 't', ...over,
});
const session: SessionInfo = { id: 9, name: 'Class | Hatha', type: 'fitness', startsAt: '2026-12-02T03:00:00Z', endsAt: '2026-12-02T04:30:00Z', teacherName: null, locationName: null };

describe('remembering payments and adding properties', () => {
  afterEach(() => vi.restoreAllMocks());
  it('remembers a succeeded payment per member and session, and ignores others', async () => {
    const kv = fakeKv();
    const env = { STATE: kv, PAYMENT_PROPS: 'true' } as unknown as Env;
    expect(await recordPayment(env, pay({ status: 'failed' }))).toBe(0);
    expect(await recordPayment(env, pay())).toBe(1);
    expect([...kv.store.keys()]).toEqual(['pay:5:9']);
    expect(JSON.parse(kv.store.get('pay:5:9')!)).toMatchObject({ methods: ['card'], amount: 150000, price: 150000, tx: 77 });
  });
  it('leaves the amount out when the transaction holds more than one item', async () => {
    const kv = fakeKv();
    await recordPayment({ STATE: kv } as unknown as Env, pay({ itemCount: 3 }));
    expect(JSON.parse(kv.store.get('pay:5:9')!).amount).toBeNull();
  });
  it('adds nothing while PAYMENT_PROPS is off, and the properties when it is on', async () => {
    const kv = fakeKv();
    await recordPayment({ STATE: kv } as unknown as Env, pay());
    expect(await paymentExtra({ STATE: kv, PAYMENT_PROPS: 'false' } as unknown as Env, session, 5)).toEqual({});
    expect(await paymentExtra({ STATE: kv, PAYMENT_PROPS: 'true' } as unknown as Env, session, 5)).toMatchObject({ payment_type: 'paid', payment_method: 'card', amount_paid: 150000, class_price: 150000 });
    expect(await paymentExtra({ STATE: kv, PAYMENT_PROPS: 'true' } as unknown as Env, session, 99)).toEqual({ payment_type: 'unknown', payment_method: 'unknown' });
  });
  it('puts class_type on session events always, and extra properties when given', () => {
    const wh = { event: 'session-booked', timestamp: 't', requestId: null, payload: { sessionBookingId: 1, sessionId: 9, targetMemberId: 5, payingMemberId: 5 } };
    const member = { id: 5, email: 'a@b.co', firstName: 'A', lastName: 'B' };
    expect(buildSessionEvent(wh, session, member)!.properties).toMatchObject({ class_type: 'class' });
    expect(buildSessionEvent(wh, session, member)!.properties).not.toHaveProperty('payment_type');
    expect(buildSessionEvent(wh, session, member, { payment_type: 'paid' })!.properties).toMatchObject({ class_type: 'class', payment_type: 'paid' });
  });
  it('puts class_type and extras on the follow-up event', () => {
    const b: HostSessionBookingDto = { id: 3, member: { id: 5, firstName: 'A', lastName: 'B', email: 'a@b.co', phoneNumber: null }, checkedIn: true, ticketsBought: 1, createdAt: 't', cancelledAt: null };
    expect(buildFollowUpEvent(session, b, { payment_type: 'free' })!.properties).toMatchObject({ class_type: 'class', payment_type: 'free' });
  });
});
