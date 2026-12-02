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
 * Blocked on: how the bookings response represents check-in. The docs did not show the response schema.
 * Read it from https://static.momence.com/schema/api-v2-schema.yaml or a real response first.
 */
export async function reconcileRecentSessions(_env: Env): Promise<void> {
  log('info', 'reconcile_not_implemented');
}
