import { describe, expect, it } from 'vitest';
import {
  readBooking,
  readMember,
  readPaymentTransaction,
  readSessionDetail,
  readSessionListItem,
  readSessionWebhook,
  type HostPaymentTransactionDto,
  type HostSessionBookingDto,
  type HostSessionDetailDto,
  type HostSessionDto,
} from '../src/momence/shape';

// Fixtures use the example values published in the Momence OpenAPI schema (read 2026-12-02).

const detail: HostSessionDetailDto = {
  id: 1,
  name: 'Monday Morning Yoga',
  startsAt: '2021-01-01T00:00:00Z',
  endsAt: '2021-01-01T01:00:00Z',
  teacher: { id: 1, firstName: 'John', lastName: 'Doe' },
  isCancelled: false,
  inPersonLocation: { id: 1, name: 'Main Studio' },
};

const listItem: HostSessionDto = {
  id: 1,
  name: 'Stretching with John',
  type: 'fitness',
  startsAt: '2021-08-01T10:00:00Z',
  endsAt: '2021-08-01T11:00:00Z',
  teacher: { id: 1, firstName: 'John', lastName: 'Doe' },
  isCancelled: false,
  isDraft: false,
  inPersonLocation: { id: 1, name: 'Main Studio' },
};

describe('session readers', () => {
  it('reads the detail response, which has no type', () => {
    const s = readSessionDetail(detail);
    expect(s).toMatchObject({ id: 1, name: 'Monday Morning Yoga', type: 'unknown', teacherName: 'John Doe', locationName: 'Main Studio' });
  });
  it('reads the list item, which has a type', () => {
    expect(readSessionListItem(listItem).type).toBe('fitness');
  });
  it('handles a session with no teacher or location', () => {
    const s = readSessionDetail({ ...detail, teacher: null, inPersonLocation: null });
    expect(s.teacherName).toBeNull();
    expect(s.locationName).toBeNull();
  });
  it('reads a session webhook payload only when it has a name and a type', () => {
    expect(readSessionWebhook({ sessionId: 1, name: 'RA Vinyasa', type: 'Fitness' })).toMatchObject({ id: 1, type: 'fitness' });
    expect(readSessionWebhook({ sessionId: 1, name: 'RA Vinyasa' })).toBeNull();
    expect(readSessionWebhook({ name: 'RA Vinyasa', type: 'fitness' })).toBeNull();
  });
});

describe('member reader', () => {
  it('lowercases the email', () => {
    const m = readMember({ id: 5, firstName: 'John', lastName: 'Doe', email: 'John.Doe@Mail.Example.com', phoneNumber: '1234567890' });
    expect(m).toEqual({ id: 5, email: 'john.doe@mail.example.com', firstName: 'John', lastName: 'Doe' });
  });
});

describe('booking reader', () => {
  const booking: HostSessionBookingDto = {
    id: 10,
    member: { id: 5, firstName: 'John', lastName: 'Doe', email: 'john.doe@example.com', phoneNumber: '1234567890' },
    checkedIn: true,
    ticketsBought: 1,
    createdAt: '2021-01-01T00:00:00Z',
    cancelledAt: null,
  };
  it('reads check-in and cancellation', () => {
    expect(readBooking(booking)).toEqual({ id: 10, memberId: 5, checkedIn: true, cancelled: false });
    expect(readBooking({ ...booking, checkedIn: false, cancelledAt: '2021-01-01T00:00:00Z' })).toEqual({ id: 10, memberId: 5, checkedIn: false, cancelled: true });
  });
});

describe('payment transaction reader', () => {
  const tx: HostPaymentTransactionDto = {
    id: 77,
    payingMember: { id: 5, firstName: 'John', lastName: 'Doe', email: 'John.Doe@Example.com', phoneNumber: null },
    paymentStatus: 'succeeded',
    currency: 'IDR',
    priceExcludingVatInCurrency: '9.99',
    paidInCurrency: '10.42',
    vatAmountInCurrency: '0.43',
    paymentSource: 'checkout-pages',
    purchaseType: 'membership',
    transactionItems: [{ paymentMethod: 'stripe', paymentStatus: 'succeeded' }, { paymentMethod: 'classpass', paymentStatus: 'succeeded' }],
    sales: [{ id: 1, saleDate: '2021-01-01T00:00:00Z', items: [{ itemType: 'session', itemName: 'Class | Hatha', quantity: 1, session: { id: 9 }, targetMember: { id: 5 } }, { itemType: 'membership', itemName: 'Monthly Membership for Johns', quantity: 1 }] }],
    refunds: [],
    createdAt: '2021-01-01T00:00:00Z',
  };
  it('reads amounts as numbers and items as lists', () => {
    expect(readPaymentTransaction(tx)).toMatchObject({
      id: 77,
      memberId: 5,
      email: 'john.doe@example.com',
      status: 'succeeded',
      paidInCurrency: 10.42,
      itemNames: ['Class | Hatha', 'Monthly Membership for Johns'],
      itemTypes: ['session', 'membership'],
      paymentMethods: ['stripe', 'classpass'],
      sessionIds: [9],
      targetMemberIds: [5],
      refunded: false,
    });
  });
  it('flags a refunded transaction', () => {
    expect(readPaymentTransaction({ ...tx, refunds: [{ id: 1 }] }).refunded).toBe(true);
  });
});

describe('payment transaction reader, discovery fields', () => {
  it('copes with a transaction that has no transaction items or session', () => {
    const r = readPaymentTransaction({
      id: 1, payingMember: { id: 5, firstName: 'A', lastName: 'B', email: 'a@b.co', phoneNumber: null }, paymentStatus: 'succeeded', currency: 'IDR',
      priceExcludingVatInCurrency: '0', paidInCurrency: '0', vatAmountInCurrency: '0', paymentSource: 'pos', purchaseType: 'session',
      sales: [{ id: 1, saleDate: 't', items: [{ itemType: 'session', itemName: 'x', quantity: 1 }] }], refunds: [], createdAt: 't',
    });
    expect(r.paymentMethods).toEqual([]);
    expect(r.sessionIds).toEqual([]);
    expect(r.paidInCurrency).toBe(0);
  });
});
