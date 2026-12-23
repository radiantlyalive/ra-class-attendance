import type { Env } from '../env';
import { listEventsSince } from '../klaviyo/client';
import { log } from '../lib/log';
import type { PaymentInfo } from '../momence/shape';

/** Klaviyo metric "Received Email". */
const RECEIVED_EMAIL_METRIC = 'VYmuJ8';
const DAY = 24 * 3600;
const PENDING_TTL = 3 * DAY;
const BOUGHT_TTL = 400 * DAY;
const SHOWN_TTL = 400 * DAY;
/** A block sent but not yet confirmed as delivered blocks a second block for this long, so two classes on one day do not get it twice. */
const PENDING_GUARD_MS = 6 * 3600_000;
const POLL_OVERLAP_MS = 20 * 60_000;
const CURSOR_KEY = 'rdpoll:cursor';

const shownKey = (m: number): string => `rdshown:${m}`;
const boughtKey = (m: number): string => `rdbought:${m}`;
const pendingKey = (hash: string): string => `rdpending:${hash}`;

async function emailHash(email: string): Promise<string> {
  const bytes = new TextEncoder().encode(email.trim().toLowerCase());
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function mode(env: Env): 'true' | 'log' | 'off' {
  const m = (env.RADIANT_DAY_PROPS ?? '').toLowerCase();
  return m === 'true' ? 'true' : m === 'log' ? 'log' : 'off';
}

export interface RadiantDayDecision {
  extra: Record<string, unknown>;
  /** Call after the follow-up event was really sent. Records that the block is on its way, pending delivery. */
  commit: () => Promise<void>;
}

const NOTHING: RadiantDayDecision = { extra: {}, commit: async () => {} };

/**
 * Should this guest's post-class email carry the Radiant Day block? Yes once per guest: never shown (or shown
 * RADIANT_DAY_REPEAT_DAYS ago, when that is above 0), not a Radiant Day buyer, and no block already on its way.
 * "Shown" is only recorded after Klaviyo reports the email as received (markDeliveredRadiantDay).
 */
export async function radiantDayDecision(env: Env, memberId: number, email: string, nowMs: number = Date.now()): Promise<RadiantDayDecision> {
  const m = mode(env);
  if (m === 'off') return NOTHING;
  const hash = await emailHash(email);
  const repeatDays = Number(env.RADIANT_DAY_REPEAT_DAYS ?? '0');
  let eligible = true;
  let reason = 'first';
  if (await env.STATE.get(boughtKey(memberId))) { eligible = false; reason = 'bought'; }
  else {
    const shown = (await env.STATE.get(shownKey(memberId), 'json')) as { at?: string } | null;
    if (shown) {
      const age = nowMs - Date.parse(shown.at ?? '');
      if (!(repeatDays > 0 && Number.isFinite(age) && age >= repeatDays * DAY * 1000)) { eligible = false; reason = 'already_shown'; }
      else reason = 'repeat';
    }
    if (eligible) {
      const pending = (await env.STATE.get(pendingKey(hash), 'json')) as { at?: number } | null;
      if (pending && nowMs - Number(pending.at) < PENDING_GUARD_MS) { eligible = false; reason = 'pending'; }
    }
  }
  log('info', 'radiant_day_decision', { memberId, show: eligible, reason, mode: m });
  if (!eligible || m === 'log') return NOTHING;
  return {
    extra: { show_radiant_day: true },
    commit: async () => {
      await env.STATE.put(pendingKey(hash), JSON.stringify({ member: memberId, at: nowMs }), { expirationTtl: PENDING_TTL });
    },
  };
}

/** Remember a guest who bought Radiant Day, so the offer is never shown to them. */
export async function noteRadiantDayPurchase(env: Env, pay: PaymentInfo): Promise<void> {
  if (pay.status !== 'succeeded') return;
  if (!pay.itemNames.some((n) => /radiant\s*day/i.test(n))) return;
  await env.STATE.put(boughtKey(pay.memberId), '1', { expirationTtl: BOUGHT_TTL });
  log('info', 'radiant_day_buyer_noted', { memberId: pay.memberId, paymentTransactionId: pay.id });
}

/**
 * Cron job: ask Klaviyo which post-class emails were received since the last run, and for each guest with a
 * block on its way, record "shown". A bounced or dropped email is never received, so the guest stays unshown
 * and the pending mark expires after 3 days. Read only on the Klaviyo side. Logs counts and ids only.
 */
export async function markDeliveredRadiantDay(env: Env, nowMs: number = Date.now()): Promise<{ checked: number; marked: number }> {
  const result = { checked: 0, marked: 0 };
  // "log" mode also reads, to prove the Klaviyo key can read events. It marks nothing, because log mode records no pending guests.
  if (mode(env) === 'off') return result;
  const flowId = env.FEEDBACK_FLOW_ID ?? 'SSy4dx';
  const saved = await env.STATE.get(CURSOR_KEY);
  const since = new Date((saved ? Date.parse(saved) : nowMs - 3 * 3600_000) - POLL_OVERLAP_MS).toISOString();
  try {
    const events = await listEventsSince(env, RECEIVED_EMAIL_METRIC, since);
    for (const ev of events) {
      if (String(ev.props['$flow'] ?? '') !== flowId || !ev.email) continue;
      result.checked++;
      const hash = await emailHash(ev.email);
      const pending = (await env.STATE.get(pendingKey(hash), 'json')) as { member?: number } | null;
      if (!pending?.member) continue;
      await env.STATE.put(shownKey(pending.member), JSON.stringify({ at: ev.datetime || new Date(nowMs).toISOString() }), { expirationTtl: SHOWN_TTL });
      await env.STATE.delete(pendingKey(hash));
      result.marked++;
    }
    await env.STATE.put(CURSOR_KEY, new Date(nowMs).toISOString());
    log('info', 'radiant_day_poll', { ...result });
  } catch (e) {
    log('warn', 'radiant_day_poll_failed', { error: e instanceof Error ? e.message : 'unknown' });
  }
  return result;
}
