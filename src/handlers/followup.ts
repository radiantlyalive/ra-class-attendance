import type { Env } from '../env';
import { buildFeedbackUrl } from '../feedback/handler';
import { saveMeta } from '../feedback/store';
import { buildFollowUpEvent, FOLLOWUP_DELAY_MINUTES } from '../events';
import { sendEvent } from '../klaviyo/client';
import { log } from '../lib/log';
import { MomenceClient } from '../momence/client';
import { firstClassExtra } from './firstclass';
import { radiantDayDecision } from './radiantday';
import { paymentExtra } from './paymentprops';

/** How far back to look. Wider than the cron gap, so a missed run is caught by the next one. */
export const FOLLOWUP_LOOKBACK_HOURS = 3;
const SEEN_TTL_SECONDS = 3 * 24 * 3600;
const MAX_EVENTS_PER_RUN = 200;

export interface FollowUpResult {
  sessions: number;
  sent: number;
  skipped: number;
  failedSessions: number;
}

/**
 * Cron job: for every session that ended 60 minutes to 3 hours ago, send one "Class Follow-up Due" event per
 * checked-in attendee. The post-class email flow triggers on that event, so it arrives 60 to 90 minutes after
 * the class (the cron runs every 30 minutes).
 *
 * Safe to run repeatedly: a KV mark per booking plus the Klaviyo unique_id stop double sends. A booking is
 * marked only after a real send, so DRY_RUN never marks anything. Logs ids only.
 */
export async function sendPostClassFollowUps(env: Env, nowMs: number = Date.now()): Promise<FollowUpResult> {
  const momence = new MomenceClient(env);
  const latestEnd = nowMs - FOLLOWUP_DELAY_MINUTES * 60_000;
  const earliestEnd = nowMs - FOLLOWUP_LOOKBACK_HOURS * 3_600_000;
  const result: FollowUpResult = { sessions: 0, sent: 0, skipped: 0, failedSessions: 0 };

  const sessions = await momence.listSessionsEndedBetween(new Date(earliestEnd).toISOString(), new Date(latestEnd).toISOString());

  for (const session of sessions) {
    const end = session.endsAt ? Date.parse(session.endsAt) : NaN;
    if (!Number.isFinite(end) || end > latestEnd || end < earliestEnd) continue; // defensive: honour the window
    result.sessions++;
    try {
      const bookings = await momence.listCheckedInBookings(session.id);
      for (const booking of bookings) {
        if (result.sent >= MAX_EVENTS_PER_RUN) break;
        const key = `followup:${booking.id}`;
        if (await env.STATE.get(key)) continue;
        const extra = await paymentExtra(env, session, booking.member.id);
        Object.assign(extra, await firstClassExtra(env, momence, booking.member.id, session));
        const rd = await radiantDayDecision(env, booking.member.id, booking.member.email ?? '');
        Object.assign(extra, rd.extra);
        const feedbackUrl = await buildFeedbackUrl(env, { bookingId: booking.id, sessionId: session.id, memberId: booking.member.id }, end);
        if (feedbackUrl) extra.feedback_url = feedbackUrl;
        const evt = buildFollowUpEvent(session, booking, extra);
        if (!evt) {
          result.skipped++;
          log('warn', 'followup_no_email', { sessionId: session.id, bookingId: booking.id });
          continue;
        }
        if (feedbackUrl) {
          await saveMeta(env, booking.id, {
            firstName: booking.member.firstName?.trim() || null,
            sessionName: session.name,
            classType: String(evt.properties?.class_type ?? 'unknown'),
            teacherName: session.teacherName,
            sessionStart: session.startsAt,
            sessionEnd: session.endsAt,
          });
        }
        const outcome = await sendEvent(env, evt);
        if (outcome === 'sent') {
          await env.STATE.put(key, '1', { expirationTtl: SEEN_TTL_SECONDS });
          await rd.commit();
          result.sent++;
        }
      }
    } catch (e) {
      result.failedSessions++;
      log('error', 'followup_session_failed', { sessionId: session.id, error: e instanceof Error ? e.message : 'unknown' });
    }
  }

  log('info', 'followup_run', { ...result });
  return result;
}
