import type { Env } from '../env';
import { log } from '../lib/log';
import type { MomenceClient } from '../momence/client';
import type { SessionInfo } from '../momence/shape';

/** Session types that trigger the follow-up email. Same list as CLASS_SESSION_TYPES. */
function classTypes(env: Env): Set<string> {
  return new Set((env.CLASS_SESSION_TYPES ?? 'fitness,special-event-new').split(',').map((s) => s.trim()).filter(Boolean));
}

interface MemberBookingRow {
  id: number;
  checkedIn: boolean;
  cancelledAt: string | null;
  session: { id: number; type?: string; startsAt?: string };
}

const MAX_PAGES = 5;
const PAGE_SIZE = 100;
const NOT_FIRST_TTL = 400 * 24 * 3600;

/**
 * Is this the guest's first class? True when Momence shows no earlier class they were checked in to
 * (not cancelled, a class type, starting before this session). False when there is one. Null when
 * Momence could not answer, so the caller sends the version without the Radiant Day block.
 *
 * "Not first" is remembered per member, so Momence is asked once for regulars.
 */
export async function isFirstClass(env: Env, momence: MomenceClient, memberId: number, session: SessionInfo): Promise<boolean | null> {
  const cacheKey = `notfirst:${memberId}`;
  if (await env.STATE.get(cacheKey)) return false;
  const types = classTypes(env);
  const thisStart = Date.parse(session.startsAt ?? '');
  try {
    let seen = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res: any = await momence.get(`/host/members/${memberId}/sessions`, {
        page, pageSize: PAGE_SIZE, sortBy: 'startsAt', sortOrder: 'ASC', includeCancelled: false,
      });
      const rows = (res?.payload ?? []) as MemberBookingRow[];
      seen += rows.length;
      for (const r of rows) {
        if (!r.checkedIn || r.cancelledAt) continue;
        if (r.session?.id === session.id) continue;
        if (!types.has(String(r.session?.type ?? ''))) continue;
        const start = Date.parse(r.session?.startsAt ?? '');
        if (Number.isFinite(start) && Number.isFinite(thisStart) && start < thisStart) {
          await env.STATE.put(cacheKey, '1', { expirationTtl: NOT_FIRST_TTL });
          log('info', 'first_class_check', { memberId, sessionId: session.id, first: false, rowsRead: seen });
          return false;
        }
      }
      const total = Number(res?.pagination?.totalCount ?? 0);
      if (rows.length === 0 || (page + 1) * PAGE_SIZE >= total) break;
    }
    log('info', 'first_class_check', { memberId, sessionId: session.id, first: true, rowsRead: seen });
    return true;
  } catch (e) {
    log('warn', 'first_class_check_failed', { memberId, sessionId: session.id, error: e instanceof Error ? e.message : 'unknown' });
    return null;
  }
}

/**
 * FIRST_CLASS_PROPS: "true" adds first_class to the follow-up event; "log" runs the check and only logs it;
 * anything else does nothing and makes no Momence call.
 */
export async function firstClassExtra(env: Env, momence: MomenceClient, memberId: number, session: SessionInfo): Promise<Record<string, unknown>> {
  const mode = (env.FIRST_CLASS_PROPS ?? 'off').toLowerCase();
  if (mode !== 'true' && mode !== 'log') return {};
  const first = await isFirstClass(env, momence, memberId, session);
  return mode === 'true' && first !== null ? { first_class: first } : {};
}
