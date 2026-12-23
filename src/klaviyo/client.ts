import type { Env } from '../env';
import { isTrue } from '../env';
import { log } from '../lib/log';

const BASE = 'https://a.klaviyo.com/api';

export interface EventInput {
  metric: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  properties: Record<string, unknown>;
  time: string; // ISO 8601
  uniqueId: string; // idempotency: the same id is never counted twice by Klaviyo
  value?: number; // optional monetary value (payment events)
  valueCurrency?: string; // ISO 4217, only sent with value
}

export function buildEventBody(e: EventInput): unknown {
  const profileAttrs: Record<string, unknown> = { email: e.email };
  if (e.firstName) profileAttrs.first_name = e.firstName;
  if (e.lastName) profileAttrs.last_name = e.lastName;
  return {
    data: {
      type: 'event',
      attributes: {
        properties: { ...e.properties, $event_id: e.uniqueId },
        time: e.time,
        unique_id: e.uniqueId,
        ...(e.value !== undefined ? { value: e.value, ...(e.valueCurrency ? { value_currency: e.valueCurrency } : {}) } : {}),
        metric: { data: { type: 'metric', attributes: { name: e.metric } } },
        profile: { data: { type: 'profile', attributes: profileAttrs } },
      },
    },
  };
}

async function kfetch(env: Env, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = {
    Authorization: `Klaviyo-API-Key ${env.KLAVIYO_PRIVATE_KEY}`,
    revision: env.KLAVIYO_REVISION,
    Accept: 'application/vnd.api+json',
    'Content-Type': 'application/vnd.api+json',
  };
  let res: Response | undefined;
  for (let attempt = 0; attempt < 4; attempt++) {
    res = await fetch(`${BASE}${path}`, { ...init, headers });
    if (res.status !== 429 && res.status < 500) return res;
    const wait = Number(res.headers.get('retry-after')) || 2 ** attempt;
    await new Promise((r) => setTimeout(r, Math.min(wait, 10) * 1000));
  }
  return res!;
}

export async function sendEvent(env: Env, e: EventInput): Promise<'sent' | 'dry_run'> {
  if (isTrue(env.DRY_RUN)) {
    log('info', 'dry_run_event', { metric: e.metric, uniqueId: e.uniqueId });
    return 'dry_run';
  }
  const res = await kfetch(env, '/events', { method: 'POST', body: JSON.stringify(buildEventBody(e)) });
  if (res.status !== 202) throw new Error(`klaviyo_event_${res.status}`);
  return 'sent';
}

/** Create or update a profile and return its Klaviyo id. Does NOT change marketing consent. */
export async function upsertProfile(
  env: Env,
  p: { email: string; firstName?: string | null; lastName?: string | null; location?: Record<string, string> },
): Promise<string | null> {
  if (isTrue(env.DRY_RUN)) {
    log('info', 'dry_run_profile_upsert');
    return null;
  }
  const attributes: Record<string, unknown> = { email: p.email };
  if (p.firstName) attributes.first_name = p.firstName;
  if (p.lastName) attributes.last_name = p.lastName;
  if (p.location) attributes.location = p.location;
  const res = await kfetch(env, '/profile-import', { method: 'POST', body: JSON.stringify({ data: { type: 'profile', attributes } }) });
  if (res.status !== 200 && res.status !== 201) throw new Error(`klaviyo_profile_${res.status}`);
  const j: any = await res.json();
  return (j?.data?.id as string) ?? null;
}

export async function createList(env: Env, name: string): Promise<string> {
  const res = await kfetch(env, '/lists', { method: 'POST', body: JSON.stringify({ data: { type: 'list', attributes: { name } } }) });
  if (res.status !== 201) throw new Error(`klaviyo_list_create_${res.status}`);
  const j: any = await res.json();
  return j.data.id as string;
}

/** Adds to a list without subscribing to marketing. Consent is a separate, explicit decision. */
export async function addProfileToList(env: Env, listId: string, profileId: string): Promise<void> {
  const res = await kfetch(env, `/lists/${listId}/relationships/profiles`, {
    method: 'POST',
    body: JSON.stringify({ data: [{ type: 'profile', id: profileId }] }),
  });
  if (res.status !== 204) throw new Error(`klaviyo_list_add_${res.status}`);
}

export interface ReceivedEvent {
  datetime: string;
  props: Record<string, unknown>;
  email: string | null;
}

/** Events of one metric after a time, oldest first, with the recipient address from the event itself. Read only. Needs events:read on the key. */
export async function listEventsSince(env: Env, metricId: string, sinceIso: string, maxPages = 5): Promise<ReceivedEvent[]> {
  const out: ReceivedEvent[] = [];
  const q = new URLSearchParams({
    filter: `and(equals(metric_id,"${metricId}"),greater-than(datetime,${sinceIso}))`,
    'fields[event]': 'datetime,event_properties',
    sort: 'datetime',
    'page[size]': '200',
  });
  let path: string | null = `/events?${q.toString()}`;
  for (let page = 0; page < maxPages && path; page++) {
    const res: Response = await kfetch(env, path, { method: 'GET' });
    if (res.status !== 200) throw new Error(`klaviyo_events_${res.status}`);
    const j: any = await res.json();
    for (const ev of j.data ?? []) {
      const props = (ev.attributes?.event_properties ?? {}) as Record<string, unknown>;
      // Received Email events carry the address in their own properties, so no profile read is needed.
      const email = String(props['Recipient Email Address'] ?? props['$originating_email'] ?? '').trim();
      out.push({ datetime: String(ev.attributes?.datetime ?? ''), props, email: email || null });
    }
    const next: string | undefined = j.links?.next;
    path = next ? next.replace(BASE, '') : null;
  }
  return out;
}
