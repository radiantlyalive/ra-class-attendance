import type { Env } from '../env';
import type { FeedbackAnswers } from './questions';

const META_TTL_SECONDS = 30 * 24 * 3600;

/** Written when the follow-up event is sent. Holds what the form needs to greet the person and label the record. */
export interface FeedbackMeta {
  firstName: string | null;
  sessionName: string;
  classType: string;
  teacherName: string | null;
  sessionStart: string;
  sessionEnd: string | null;
}

export interface FeedbackRecord extends FeedbackMeta {
  bookingId: number;
  sessionId: number;
  memberId: number;
  submittedAt: string;
  answers: FeedbackAnswers;
}

export const metaKey = (bookingId: number) => `fbmeta:${bookingId}`;
export const recordKey = (bookingId: number) => `feedback:${bookingId}`;

export async function saveMeta(env: Env, bookingId: number, meta: FeedbackMeta): Promise<void> {
  await env.STATE.put(metaKey(bookingId), JSON.stringify(meta), { expirationTtl: META_TTL_SECONDS });
}

export async function loadMeta(env: Env, bookingId: number): Promise<FeedbackMeta | null> {
  return (await env.STATE.get(metaKey(bookingId), 'json')) as FeedbackMeta | null;
}

export async function hasSubmitted(env: Env, bookingId: number): Promise<boolean> {
  return (await env.STATE.get(recordKey(bookingId))) !== null;
}

export async function saveRecord(env: Env, record: FeedbackRecord): Promise<void> {
  // No expiry: this is the business record until the spreadsheet step exists.
  await env.STATE.put(recordKey(record.bookingId), JSON.stringify(record));
}
