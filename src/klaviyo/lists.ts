import type { Env } from '../env';
import { isTrue } from '../env';
import { log } from '../lib/log';
import { slugify } from '../lib/text';
import { addProfileToList, createList } from './client';

/** One Klaviyo list per class name. The mapping lives in KV under "classlist:<slug>". */
export async function resolveClassListId(env: Env, className: string): Promise<string | null> {
  const slug = slugify(className);
  if (!slug) return null;
  const key = `classlist:${slug}`;
  const existing = await env.STATE.get(key);
  if (existing) return existing;

  if (!isTrue(env.AUTO_CREATE_LISTS)) {
    log('warn', 'class_has_no_list_mapping', { slug });
    return null;
  }
  if (isTrue(env.DRY_RUN)) {
    log('info', 'dry_run_list_create', { slug });
    return null;
  }
  const id = await createList(env, `Class | ${className}`);
  await env.STATE.put(key, id);
  log('info', 'class_list_created', { slug, listId: id });
  return id;
}

export async function addToClassList(env: Env, className: string, klaviyoProfileId: string | null): Promise<'added' | 'skipped'> {
  if (!klaviyoProfileId) return 'skipped';
  const listId = await resolveClassListId(env, className);
  if (!listId) return 'skipped';
  await addProfileToList(env, listId, klaviyoProfileId);
  return 'added';
}
