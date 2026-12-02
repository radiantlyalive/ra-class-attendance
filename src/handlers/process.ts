import { isTrue, type Env } from '../env';
import { buildMembershipEvent, buildPaymentEvent, buildSessionEvent, MEMBERSHIP_EVENTS, PAYMENT_EVENTS, SESSION_EVENTS, METRICS } from '../events';
import { sendEvent, upsertProfile } from '../klaviyo/client';
import { addToClassList } from '../klaviyo/lists';
import { csvSet } from '../lib/text';
import { log } from '../lib/log';
import { MomenceClient } from '../momence/client';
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
    const session = await momence.getSession(Number(p.sessionId));
    const member = await momence.getMember(Number(p[sessionDef.memberField]));
    const evt = buildSessionEvent(wh, session, member);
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
