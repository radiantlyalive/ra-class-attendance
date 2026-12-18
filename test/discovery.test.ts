import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env';
import { processWebhook } from '../src/handlers/process';

function setup() {
  const store = new Map<string, string>([['momence:token', JSON.stringify({ access: 't', refresh: null, expiresAt: Date.now() + 3_600_000 })]]);
  const kv = { get: async (k: string, t?: string) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null), put: async () => {}, delete: async () => {}, list: async () => ({ keys: [], list_complete: true }) };
  vi.stubGlobal('fetch', async (input: any) => {
    const u = new URL(String(input));
    if (u.pathname === '/api/v2/host/payment-transactions/77') {
      return Response.json({
        id: 77, payingMember: { id: 5, firstName: 'A', lastName: 'B', email: 'a@b.co', phoneNumber: null }, paymentStatus: 'succeeded', currency: 'IDR',
        priceExcludingVatInCurrency: '100', paidInCurrency: '100', vatAmountInCurrency: '0', paymentSource: 'checkout-pages', purchaseType: 'session',
        transactionItems: [{ paymentMethod: 'classpass', paymentStatus: 'succeeded' }],
        sales: [{ id: 1, saleDate: 't', items: [{ itemType: 'session', itemName: 'Class | Hatha', quantity: 1, session: { id: 9 }, targetMember: { id: 5 } }] }],
        refunds: [], createdAt: '2026-12-02T05:00:00Z',
      });
    }
    if (u.pathname === '/api/v2/host/sessions/9') return Response.json({ id: 9, name: 'Class | Hatha', startsAt: '2026-12-02T06:00:00Z', endsAt: '2026-12-02T07:00:00Z', teacher: null, isCancelled: false, inPersonLocation: null });
    if (u.pathname === '/api/v2/host/sessions') return Response.json({ pagination: { page: 0, pageSize: 200, totalCount: 1 }, payload: [{ id: 9, name: 'Class | Hatha', type: 'fitness', startsAt: '2026-12-02T06:00:00Z', endsAt: '2026-12-02T07:00:00Z', teacher: null, isCancelled: false, isDraft: false, inPersonLocation: null }] });
    if (u.pathname === '/api/v2/host/members/5') return Response.json({ id: 5, firstName: 'A', lastName: 'B', email: 'a@b.co', phoneNumber: null });
    return new Response('nf', { status: 404 });
  });
  return { STATE: kv, DRY_RUN: 'true', MOMENCE_BASE_URL: 'https://api.momence.com/api/v2', CLASS_SESSION_TYPES: 'fitness' } as unknown as Env;
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('payment_type discovery logs', () => {
  it('logs the payment shape with ids and methods but no email or name', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((m: any) => void lines.push(String(m)));
    await processWebhook(setup(), { event: 'payment-transaction-succeeded', timestamp: 't', requestId: null, payload: { id: 77 } });
    const line = lines.find((l) => l.includes('payment_shape'))!;
    expect(line).toBeDefined();
    const j = JSON.parse(line);
    expect(j).toMatchObject({ paymentTransactionId: 77, paymentMethods: ['classpass'], sessionIds: [9], targetMemberIds: [5], paidInCurrency: 100 });
    expect(line).not.toContain('a@b.co');
  });

  it('logs a booking_seen line for session-booked with ids only', async () => {
    const lines: string[] = [];
    vi.spyOn(console, 'log').mockImplementation((m: any) => void lines.push(String(m)));
    await processWebhook(setup(), { event: 'session-booked', timestamp: 't', requestId: null, payload: { sessionId: 9, sessionBookingId: 55, payingMemberId: 5, targetMemberId: 5 } });
    const line = lines.find((l) => l.includes('booking_seen'))!;
    expect(JSON.parse(line)).toMatchObject({ sessionId: 9, bookingId: 55, targetMemberId: 5, sessionType: 'fitness' });
    expect(line).not.toContain('a@b.co');
  });
});
