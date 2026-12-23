import type { EventInput } from './klaviyo/client';
import type { HostSessionBookingDto, MemberInfo, PaymentInfo, SessionInfo } from './momence/shape';
import type { ParsedWebhook } from './momence/webhook';
import { classifyClassType } from './lib/classify';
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
  classFollowUpDue: 'Class Follow-up Due',
  /** Sent when a guest rates anything 1 or 2 out of 5. PROPOSED name, Rafa to approve before LOW_FEEDBACK_ALERT is "true". */
  lowFeedbackAlert: 'Low Feedback Alert',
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

export function buildSessionEvent(wh: ParsedWebhook, session: SessionInfo, member: MemberInfo, extra: Record<string, unknown> = {}): EventInput | null {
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
      class_type: classifyClassType(session.name, session.type),
      session_start: session.startsAt,
      session_start_local: session.startsAt ? toBaliIso(session.startsAt) : null,
      session_end: session.endsAt,
      teacher_name: session.teacherName,
      location_name: session.locationName,
      booked_by_someone_else: p.payingMemberId !== undefined && p.targetMemberId !== undefined ? p.payingMemberId !== p.targetMemberId : null,
      is_late_cancellation: p.isLateCancellation ?? null,
      cancelled_at: p.cancelledAt ?? null,
      checked_in_at: p.checkedInAt ?? null,
      ...extra,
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

/** Minutes after a session ends that the follow-up becomes due. The post-class flow triggers on this event. */
export const FOLLOWUP_DELAY_MINUTES = 60;

/**
 * Sent by the cron job (src/handlers/followup.ts) once per checked-in attendee, 30 to 60 minutes after the
 * session ends. Klaviyo flows cannot wait until a date held in an event property, so the Worker sends the
 * event at the right moment instead.
 */
export function buildFollowUpEvent(session: SessionInfo, booking: HostSessionBookingDto, extra: Record<string, unknown> = {}): EventInput | null {
  const email = booking.member.email?.trim().toLowerCase();
  const end = session.endsAt ? Date.parse(session.endsAt) : NaN;
  if (!email || !Number.isFinite(end)) return null;
  return {
    metric: METRICS.classFollowUpDue,
    email,
    firstName: booking.member.firstName,
    lastName: booking.member.lastName,
    time: new Date(end + FOLLOWUP_DELAY_MINUTES * 60_000).toISOString(),
    uniqueId: `class-followup-due:${booking.id}`,
    properties: {
      source: 'momence',
      momence_member_id: booking.member.id,
      session_id: session.id,
      session_booking_id: booking.id,
      session_name: session.name,
      session_type: session.type,
      class_type: classifyClassType(session.name, session.type),
      session_start: session.startsAt,
      session_start_local: session.startsAt ? toBaliIso(session.startsAt) : null,
      session_end: session.endsAt,
      session_end_local: session.endsAt ? toBaliIso(session.endsAt) : null,
      teacher_name: session.teacherName,
      location_name: session.locationName,
      ...extra,
    },
  };
}
