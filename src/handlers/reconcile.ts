import type { Env } from '../env';
import { log } from '../lib/log';

/**
 * Safety net, run by the cron trigger. NOT IMPLEMENTED YET (PLAN.md phase 3).
 *
 * Intended behaviour:
 *   1. GET /host/sessions with startAfter = now - 24h, endBefore = now, types = CLASS_SESSION_TYPES, paginated.
 *   2. For each session, GET /host/sessions/{id}/bookings (paginated, pageSize max 100).
 *   3. For each booking that is checked in and not cancelled, run the same processing as a
 *      session-booking-checked-in webhook. The Klaviyo unique_id (event:bookingId) makes repeats harmless.
 *
 * Check-in is `checkedIn: boolean` on each booking, and `cancelledAt` is set when cancelled (OpenAPI schema,
 * PLAN.md G4). Still blocked on session `type` (PLAN.md conflict C1), which the sessions list returns
 * but the session detail does not.
 */
export async function reconcileRecentSessions(_env: Env): Promise<void> {
  log('info', 'reconcile_not_implemented');
}
