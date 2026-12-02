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
 * PLAN.md G4). Use `readBooking` in `src/momence/shape.ts`. The sessions list already returns `type`, so no
 * extra lookup is needed here (PLAN.md C1).
 */
export async function reconcileRecentSessions(_env: Env): Promise<void> {
  log('info', 'reconcile_not_implemented');
}
