import type { Env } from '../env';
import { METRICS } from '../events';
import { sendEvent } from '../klaviyo/client';
import { log } from '../lib/log';
import { toBaliIso } from '../lib/text';
import { MomenceClient } from '../momence/client';
import type { HostMemberDto } from '../momence/shape';
import { displayClassName, fillQuestion, OPEN, RATINGS } from './questions';
import type { FeedbackRecord } from './store';

// Low-score alert. When a guest gives any rating of 1 or 2 (out of 5), Viva gets an email with who, what, and suggested next steps,
// and (mode "true") a Klaviyo event "Low Feedback Alert" lands on the guest's profile for later follow-up flows.
// Switch LOW_FEEDBACK_ALERT: "true" = email and event, "email" = email only, "log" = log only, anything else = off.
// Rule decided by Haidar 2026-12-23: any single rating of 1 or 2, and also a rating of 3 when the guest wrote a comment (Viva judges whether it is critical). Never logs names, emails, phone numbers or comments.

export const LOW_MAX = 2;
export const MID = 3;

/** Who a rating is about, so the alert can say whom to talk to. */
const ABOUT: Record<string, string> = {
  feeling: 'how the guest felt',
  class: 'the class',
  teacher: 'the teacher',
  teaching: 'the teacher',
  studio: 'the studio',
  reception: 'the reception',
  team: 'the RA team',
};

export interface LowRating {
  key: string;
  value: number;
  about: string;
}

export function findLowRatings(ratings: Record<string, number>, max: number = LOW_MAX): LowRating[] {
  return RATINGS.filter((q) => (ratings[q.key] ?? 99) <= max && (ratings[q.key] ?? 99) >= 1).map((q) => ({ key: q.key, value: ratings[q.key]!, about: ABOUT[q.key] ?? q.key }));
}

export interface AlertCase {
  /** "low": a rating of 1 or 2. "comment": no 1 or 2, but a 3 with a written comment. */
  kind: 'low' | 'comment';
  ratings: LowRating[];
}

/** Decides whether an answer needs Viva's attention. Null when it does not. */
export function alertCase(r: FeedbackRecord): AlertCase | null {
  const low = findLowRatings(r.answers.ratings);
  if (low.length) return { kind: 'low', ratings: low };
  const hasComment = Object.values(r.answers.text).some((t) => t.trim());
  const mid = RATINGS.filter((q) => r.answers.ratings[q.key] === MID).map((q) => ({ key: q.key, value: MID, about: ABOUT[q.key] ?? q.key }));
  if (mid.length && hasComment) return { kind: 'comment', ratings: mid };
  return null;
}

type Mode = 'true' | 'email' | 'log' | 'off';
export function alertMode(env: Env): Mode {
  const m = (env.LOW_FEEDBACK_ALERT ?? '').toLowerCase();
  return m === 'true' ? 'true' : m === 'email' ? 'email' : m === 'log' ? 'log' : 'off';
}

export interface Contact {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
}

async function fetchContact(env: Env, memberId: number): Promise<Contact | null> {
  if (!(memberId > 0)) return null; // the test link uses member 0
  const m = (await new MomenceClient(env).get(`/host/members/${memberId}`)) as HostMemberDto;
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  return { firstName: s(m.firstName), lastName: s(m.lastName), email: s(m.email)?.toLowerCase() ?? null, phone: s(m.phoneNumber) };
}

const label = (key: string, r: FeedbackRecord): string => fillQuestion(RATINGS.find((q) => q.key === key)?.label ?? key, r.teacherName, r.sessionName);

/** Plain text email for Viva. No em dashes, no HTML. */
export function buildAlertEmail(r: FeedbackRecord, low: LowRating[], contact: Contact | null, kind: 'low' | 'comment' = 'low'): { subject: string; body: string } {
  const lowest = Math.min(...low.map((l) => l.value));
  const cls = displayClassName(r.sessionName);
  const teacher = r.teacherName?.trim() || 'unknown teacher';
  const name = [contact?.firstName ?? r.firstName, contact?.lastName].filter(Boolean).join(' ') || 'name not found';
  const concerns = [...new Set(low.map((l) => l.about))];
  const people: string[] = [];
  if (low.some((l) => l.key === 'teacher' || l.key === 'teaching')) people.push(`${teacher} (teacher)`);
  if (low.some((l) => l.key === 'reception')) people.push('reception (check who was on shift)');
  if (low.some((l) => l.key === 'team')) people.push('the RA team (check who the guest met)');
  const all = RATINGS.filter((q) => r.answers.ratings[q.key] !== undefined).map((q) => `${q.key} ${r.answers.ratings[q.key]}`).join(', ');
  const comments = OPEN.filter((q) => r.answers.text[q.key]).map((q) => `${fillQuestion(q.label, r.teacherName, r.sessionName)}\n  "${r.answers.text[q.key]}"`);

  const lines = [
    kind === 'low'
      ? `A guest gave a low rating (${lowest} out of 5) after class. Please look at it today.`
      : 'A guest gave a 3 out of 5 and wrote a comment. It may be critical, so please read it today and decide.',
    '',
    `Guest: ${name}`,
    `Email: ${contact?.email ?? 'not found'}`,
    `Phone: ${contact?.phone ?? 'not found'}`,
    `Class: ${cls} with ${teacher}`,
    `Class time (Bali): ${r.sessionStart ? toBaliIso(r.sessionStart) : 'unknown'}`,
    `Answered (Bali): ${toBaliIso(r.submittedAt)}`,
    '',
    kind === 'low' ? 'Low ratings (1 or 2 out of 5):' : 'Ratings of 3 out of 5:',
    ...low.map((l) => `- ${label(l.key, r)}: ${l.value}`),
    '',
    `All ratings: ${all}`,
    `About: ${concerns.join(', ')}`,
    '',
    comments.length ? 'Comments from the guest:' : 'No written comments.',
    ...comments,
    '',
    'Suggested next steps (your call):',
    '1. Write to the guest personally within 24 hours, from your own address, not the marketing one. Thank them for the honesty.',
    '2. Invite them to a short call or a coffee at the studio to hear what happened, so we can learn from it.',
    '3. Consider a complimentary class as a thank you, and to give them a better next experience.',
    people.length ? `4. Speak with the people named, privately and fairly: ${people.join('; ')}.` : '4. Note what you learned and what changed, so we can see we are getting better.',
    '',
    `Reference: booking ${r.bookingId}, session ${r.sessionId}. The full answer is in the RA Feedback sheet.`,
  ];
  return { subject: kind === 'low' ? `Low feedback (${lowest}/5): ${cls} with ${teacher}` : `Feedback to review (3/5 with a comment): ${cls} with ${teacher}`, body: lines.join('\n') };
}

const emailDone = (id: number) => `fblowmail:${id}`;
const eventDone = (id: number) => `fblowevt:${id}`;
const pendingKey = (id: number) => `fblowpending:${id}`;

async function postAlertEmail(env: Env, bookingId: number, mail: { subject: string; body: string }): Promise<void> {
  const res = await fetch(env.SHEET_WEBHOOK_URL!, {
    method: 'POST',
    headers: { 'content-type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ key: env.SHEET_WEBHOOK_KEY, alert: { bookingId, subject: mail.subject, body: mail.body } }),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`alert_webhook_${res.status}`);
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
  if (!body?.ok) throw new Error(`alert_webhook_rejected:${String(body?.error ?? 'no_json_reply').slice(0, 60)}`);
}

/** Does the work for one record. Returns true when everything that is switched on has been done. */
async function runAlert(env: Env, record: FeedbackRecord, mode: Mode): Promise<boolean> {
  const found = alertCase(record);
  if (!found) return true;
  const low = found.ratings;
  const id = record.bookingId;
  const needEmail = !(await env.STATE.get(emailDone(id)));
  const needEvent = mode === 'true' && !(await env.STATE.get(eventDone(id)));
  if (!needEmail && !needEvent) return true;

  let contact: Contact | null = null;
  try {
    contact = await fetchContact(env, record.memberId);
  } catch (e) {
    log('warn', 'low_feedback_contact_failed', { bookingId: id, memberId: record.memberId, error: e instanceof Error ? e.message : 'unknown' });
  }
  let ok = true;

  if (needEmail) {
    try {
      if (!env.SHEET_WEBHOOK_URL || !env.SHEET_WEBHOOK_KEY) throw new Error('alert_webhook_not_configured');
      await postAlertEmail(env, id, buildAlertEmail(record, low, contact, found.kind));
      await env.STATE.put(emailDone(id), '1');
      log('info', 'low_feedback_email_sent', { bookingId: id });
    } catch (e) {
      ok = false;
      log('error', 'low_feedback_email_failed', { bookingId: id, error: e instanceof Error ? e.message : 'unknown' });
    }
  }

  if (needEvent) {
    try {
      if (!contact?.email) throw new Error('no_guest_email');
      const concerns = [...new Set(low.map((l) => l.about))];
      await sendEvent(env, {
        metric: METRICS.lowFeedbackAlert,
        email: contact.email,
        firstName: contact.firstName ?? record.firstName,
        lastName: contact.lastName,
        time: record.submittedAt,
        uniqueId: `low_feedback:${id}`,
        properties: {
          source: 'feedback_form',
          momence_member_id: record.memberId,
          session_id: record.sessionId,
          session_booking_id: id,
          session_name: record.sessionName,
          teacher_name: record.teacherName,
          session_start_local: record.sessionStart ? toBaliIso(record.sessionStart) : null,
          alert_kind: found.kind,
          lowest_rating: Math.min(...low.map((l) => l.value)),
          low_ratings: low.map((l) => `${l.key}:${l.value}`),
          concerns,
          mentions_teacher: low.some((l) => l.key === 'teacher' || l.key === 'teaching'),
          has_comment: Object.keys(record.answers.text).length > 0,
        },
      });
      await env.STATE.put(eventDone(id), '1');
    } catch (e) {
      // A guest without an email in Momence can never get the event, so do not retry that forever.
      const msg = e instanceof Error ? e.message : 'unknown';
      if (msg === 'no_guest_email' && !(await env.STATE.get(eventDone(id)))) await env.STATE.put(eventDone(id), 'skipped');
      else ok = false;
      log('error', 'low_feedback_event_failed', { bookingId: id, error: msg });
    }
  }
  return ok;
}

/** Called right after a feedback answer is saved. Never throws: the guest's thank-you page must not depend on it. */
export async function handleLowFeedback(env: Env, record: FeedbackRecord): Promise<void> {
  try {
    const mode = alertMode(env);
    if (mode === 'off') return;
    const found = alertCase(record);
    if (!found) return;
    const low = found.ratings;
    log('info', 'low_feedback', { bookingId: record.bookingId, sessionId: record.sessionId, memberId: record.memberId, kind: found.kind, lowCount: low.length, lowest: Math.min(...low.map((l) => l.value)), about: [...new Set(low.map((l) => l.about))], mode });
    if (mode === 'log') return;
    if (!(await runAlert(env, record, mode))) await env.STATE.put(pendingKey(record.bookingId), '1');
  } catch (e) {
    log('error', 'low_feedback_crashed', { bookingId: record.bookingId, error: e instanceof Error ? e.message : 'unknown' });
  }
}

/** Cron: retry alerts that failed (script down, Klaviyo error). Done flags make a retry safe. */
export async function flushPendingLowFeedback(env: Env): Promise<{ done: number; failed: number }> {
  const out = { done: 0, failed: 0 };
  const mode = alertMode(env);
  if (mode === 'off' || mode === 'log') return out;
  const { keys } = await env.STATE.list({ prefix: 'fblowpending:', limit: 25 });
  for (const k of keys) {
    const id = Number(k.name.slice('fblowpending:'.length));
    const rec = (await env.STATE.get(`feedback:${id}`, 'json')) as FeedbackRecord | null;
    if (!rec) { await env.STATE.delete(k.name); continue; }
    if (await runAlert(env, rec, mode)) { await env.STATE.delete(k.name); out.done++; } else out.failed++;
  }
  if (out.done || out.failed) log('info', 'low_feedback_flush', out);
  return out;
}

