import { isTrue, type Env } from '../env';
import { buildMembershipEvent, buildPaymentEvent, buildSessionEvent, MEMBERSHIP_EVENTS, PAYMENT_EVENTS, SESSION_EVENTS, METRICS } from '../events';
import { sendEvent, upsertProfile } from '../klaviyo/client';
import { addToClassList } from '../klaviyo/lists';
import { csvSet } from '../lib/text';
import { noteBooking, paymentExtra, recordPayment } from './paymentprops';
import { noteRadiantDayPurchase } from './radiantday';
import { log } from '../lib/log';
import { MomenceClient, MomenceHttpError } from '../momence/client';
import { UNKNOWN_SESSION_TYPE, type SessionInfo } from '../momence/shape';
import type { ParsedWebhook } from '../momence/webhook';

export type Outcome = 'sent' | 'dry_run' | 'skipped' | 'ignored' | 'cached';

/**
 * Route one verified webhook. Throw on transient failure so the caller returns 5xx and Momence can retry.
 * Return normally for anything that retrying will not fix.
 */
export async function processWebhook(env: Env, wh: ParsedWebhook): Promise<Outcome> {
  const momence = new MomenceClient(env);
  const p = wh.payload;

  // 1. Booking activity: event for every session type; per-class list only for checked-in classes.
  const sessionDef = SESSION_EVENTS[wh.event];
  if (sessionDef) {
    const sessionId = Number(p.sessionId);
    let session: SessionInfo;
    let sessionLookup: Record<string, unknown> = {};
    try {
      session = await momence.getSession(sessionId);
    } catch (e) {
      // 403 or 404 never recovers on retry (seen on session-booking-cancelled for a removed session, 2026-12-02),
      // so retrying would loop forever. Send the event with the ids only and flag it.
      if (!(e instanceof MomenceHttpError) || (e.status !== 403 && e.status !== 404)) throw e;
      log('warn', 'session_unavailable', { sessionId, event: wh.event, status: e.status });
      session = { id: sessionId, name: 'Unavailable session', type: UNKNOWN_SESSION_TYPE, startsAt: '', endsAt: null, teacherName: null, locationName: null };
      sessionLookup = { session_lookup: 'unavailable' };
    }
    const member = await momence.getMember(Number(p[sessionDef.memberField]));
    if (wh.event === 'session-booked') {
      // Discovery log for payment_type (PLAN.md): ids and enum values only. Compared with payment_shape lines
      // to learn which bookings arrive with no payment message (free, membership, ClassPass).
      log('info', 'booking_seen', { sessionId: session.id, bookingId: p.sessionBookingId, targetMemberId: p.targetMemberId, payingMemberId: p.payingMemberId, sessionType: session.type });
    }
    if (wh.event === 'session-booked') await noteBooking(env, member.id, session.id);
    const evt = buildSessionEvent(wh, session, member, { ...(await paymentExtra(env, session, member.id)), ...sessionLookup });
    if (!evt) {
      log('warn', 'no_email_for_member', { memberId: member.id, event: wh.event });
      return 'skipped';
    }
    const result = await sendEvent(env, evt);

    const isClass = csvSet(env.CLASS_SESSION_TYPES).has(session.type);
    if (sessionDef.metric === METRICS.sessionCheckedIn && isClass) {
      const profileId = await upsertProfile(env, { email: evt.email, firstName: evt.firstName, lastName: evt.lastName });
      const listed = await addToClassList(env, session.name, profileId);
      log('info', 'checked_in_list_result', { sessionId: session.id, listed });
    }
    return result;
  }

  // 2. Membership lifecycle.
  if (MEMBERSHIP_EVENTS[wh.event]) {
    const member = await momence.getMember(Number(p.memberId));
    const evt = buildMembershipEvent(wh, member);
    if (!evt) return 'skipped';
    return sendEvent(env, evt);
  }

  // 3. Payments. The webhook payload is only { id }, so read the transaction for the member and amounts.
  if (PAYMENT_EVENTS[wh.event]) {
    const pay = await momence.getPaymentTransaction(Number(p.id));
    // Discovery log for payment_type: ids, amounts and enum values only, never email or name.
    log('info', 'payment_shape', {
      paymentTransactionId: pay.id,
      status: pay.status,
      purchaseType: pay.purchaseType,
      paymentSource: pay.paymentSource,
      paymentMethods: pay.paymentMethods,
      itemTypes: pay.itemTypes,
      sessionIds: pay.sessionIds,
      targetMemberIds: pay.targetMemberIds,
      paidInCurrency: pay.paidInCurrency,
      currency: pay.currency,
      itemCount: pay.itemCount,
      itemUnitPrices: pay.sessionItems.map((i) => i.unitPrice),
      itemUnitTaxes: pay.sessionItems.map((i) => i.unitTax),
    });
    await recordPayment(env, pay);
    await noteRadiantDayPurchase(env, pay);
    const evt = buildPaymentEvent(wh, pay);
    if (!evt) {
      log('warn', 'no_email_for_payer', { paymentTransactionId: pay.id, event: wh.event });
      return 'skipped';
    }
    return sendEvent(env, evt);
  }

  // 4. Profile data.
  if (wh.event === 'member-assigned' || wh.event === 'member-updated') {
    if (!p.email) return 'skipped';
    await upsertProfile(env, { email: String(p.email).toLowerCase(), firstName: p.firstName, lastName: p.lastName });
    return isTrue(env.DRY_RUN) ? 'dry_run' : 'sent';
  }
  if (wh.event === 'member-address-created' || wh.event === 'member-address-updated') {
    const member = await momence.getMember(Number(p.memberId));
    if (!member.email) return 'skipped';
    await upsertProfile(env, {
      email: member.email,
      location: { address1: p.address, city: p.city, zip: p.zipcode, country: p.country },
    });
    return isTrue(env.DRY_RUN) ? 'dry_run' : 'sent';
  }

  // 5. Keep the session cache warm so check-ins need fewer API calls.
  if (wh.event === 'session-created' || wh.event === 'session-updated') {
    await momence.cacheSessionFromWebhook(p);
    return 'cached';
  }

  // 6. Known but not handled: member-address-deleted, host-report-run-completed (intentionally ignored).
  log('info', 'event_not_handled', { event: wh.event });
  return 'ignored';
}
