import type { EventInput } from './klaviyo/client';
import type { MemberInfo, PaymentInfo, SessionInfo } from './momence/shape';
import type { ParsedWebhook } from './momence/webhook';
import { toBaliIso } from './lib/text';

/**
 * PROPOSED Klaviyo metric names. Rafa must approve these before DRY_RUN is turned off
 * (see docs/EVENT_MAP.md). Renaming is a one-line change here.
 */
export const METRICS = {
  sessionBooked: 'Session Booked',
  sessionBookingCancelled: 'Session Booking Cancelled',
  sessionCheckedIn: 'Session Checked In',
  sessionNoShow: 'Session No Show',
  membershipActivated: 'Membership Activated',
  membershipCancelledAfterFailedRenewal: 'Membership Cancelled After Failed Renewal',
  membershipFrozen: 'Membership Frozen',
  membershipRenewalCancelled: 'Membership Renewal Cancelled',
  membershipRenewalFailed: 'Membership Renewal Failed',
  membershipRenewalUncancelled: 'Membership Renewal Uncancelled',
  membershipUnfrozen: 'Membership Unfrozen',
  paymentSucceeded: 'Payment Succeeded',
  paymentPending: 'Payment Pending',
  paymentFailed: 'Payment Failed',
} as const;

export const SESSION_EVENTS: Record<string, { metric: string; memberField: string }> = {
  'session-booked': { metric: METRICS.sessionBooked, memberField: 'targetMemberId' },
  'session-booking-cancelled': { metric: METRICS.sessionBookingCancelled, memberField: 'targetMemberId' },
  'session-booking-checked-in': { metric: METRICS.sessionCheckedIn, memberField: 'memberId' },
  'session-booking-no-show': { metric: METRICS.sessionNoShow, memberField: 'memberId' },
};

export const MEMBERSHIP_EVENTS: Record<string, string> = {
  'bought-membership-activated': METRICS.membershipActivated,
  'bought-membership-cancelled-after-failed-renewal': METRICS.membershipCancelledAfterFailedRenewal,
  'bought-membership-frozen': METRICS.membershipFrozen,
  'bought-membership-renewal-cancelled': METRICS.membershipRenewalCancelled,
  'bought-membership-renewal-failed': METRICS.membershipRenewalFailed,
  'bought-membership-renewal-uncancelled': METRICS.membershipRenewalUncancelled,
  'bought-membership-unfrozen': METRICS.membershipUnfrozen,
};

export const PAYMENT_EVENTS: Record<string, string> = {
  'payment-transaction-succeeded': METRICS.paymentSucceeded,
  'payment-transaction-pending': METRICS.paymentPending,
  'payment-transaction-failed': METRICS.paymentFailed,
};

/** The moment the thing happened, not the moment the webhook arrived, where Momence tells us. */
function eventTime(wh: ParsedWebhook): string {
  const p = wh.payload;
  return String(p.checkedInAt ?? p.cancelledAt ?? wh.timestamp);
}

export function buildSessionEvent(wh: ParsedWebhook, session: SessionInfo, member: MemberInfo): EventInput | null {
  const def = SESSION_EVENTS[wh.event];
  if (!def || !member.email) return null;
  const p = wh.payload;
  const bookingId = p.sessionBookingId;
  return {
    metric: def.metric,
    email: member.email,
    firstName: member.firstName,
    lastName: member.lastName,
    time: eventTime(wh),
    uniqueId: `${wh.event}:${bookingId}`,
    properties: {
      source: 'momence',
      momence_member_id: member.id,
      session_id: session.id,
      session_booking_id: bookingId,
      session_name: session.name,
      session_type: session.type,
      session_start: session.startsAt,
      session_start_local: session.startsAt ? toBaliIso(session.startsAt) : null,
      session_end: session.endsAt,
      teacher_name: session.teacherName,
      location_name: session.locationName,
      booked_by_someone_else: p.payingMemberId !== undefined && p.targetMemberId !== undefined ? p.payingMemberId !== p.targetMemberId : null,
      is_late_cancellation: p.isLateCancellation ?? null,
      cancelled_at: p.cancelledAt ?? null,
      checked_in_at: p.checkedInAt ?? null,
    },
  };
}

export function buildMembershipEvent(wh: ParsedWebhook, member: MemberInfo): EventInput | null {
  const metric = MEMBERSHIP_EVENTS[wh.event];
  if (!metric || !member.email) return null;
  const p = wh.payload;
  return {
    metric,
    email: member.email,
    firstName: member.firstName,
    lastName: member.lastName,
    time: wh.timestamp,
    uniqueId: `${wh.event}:${p.boughtMembershipId}:${p.seriesIndex ?? 0}:${wh.requestId ?? wh.timestamp}`,
    properties: {
      source: 'momence',
      momence_member_id: member.id,
      bought_membership_id: p.boughtMembershipId,
      membership_id: p.membershipId,
      membership_type: p.type ?? null,
      subscription_series_id: p.subscriptionSeriesId ?? null,
      series_index: p.seriesIndex ?? null,
      start_date: p.startDate ?? null,
      end_date: p.endDate ?? null,
      freeze_at: p.freezeAt ?? null,
      unfreeze_at: p.unfreezeAt ?? null,
    },
  };
}

export function buildPaymentEvent(wh: ParsedWebhook, pay: PaymentInfo): EventInput | null {
  const metric = PAYMENT_EVENTS[wh.event];
  if (!metric || !pay.email) return null;
  return {
    metric,
    email: pay.email,
    firstName: pay.firstName,
    lastName: pay.lastName,
    time: pay.createdAt || wh.timestamp,
    uniqueId: `${wh.event}:${pay.id}`,
    value: pay.paidInCurrency,
    valueCurrency: pay.currency,
    properties: {
      source: 'momence',
      momence_member_id: pay.memberId,
      payment_transaction_id: pay.id,
      payment_status: pay.status,
      currency: pay.currency,
      paid_in_currency: pay.paidInCurrency,
      price_excluding_vat: pay.priceExcludingVatInCurrency,
      vat_amount: pay.vatAmountInCurrency,
      purchase_type: pay.purchaseType,
      payment_source: pay.paymentSource,
      item_names: pay.itemNames,
      item_types: pay.itemTypes,
      refunded: pay.refunded,
    },
  };
}
