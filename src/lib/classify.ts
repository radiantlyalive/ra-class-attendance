// Name-based labels for session events. Approved by Rafa (relayed by Haidar, 2026-12-02), see docs/PAYMENT_TYPE.md.

export type ClassType = 'class' | 'community_event' | 'workshop' | 'sound_healing' | 'kirtan' | 'event';

const prefixOf = (name: string): string => {
  const i = name.indexOf('|');
  return i === -1 ? '' : name.slice(0, i).trim().toLowerCase();
};

/**
 * class_type from the Momence session name. Keywords win over the prefix, so "Community | Vocal Sound Healing"
 * is sound_healing. With no recognised prefix, Momence's own type decides: fitness is a class, anything else an event.
 */
export function classifyClassType(name: string, sessionType: string): ClassType {
  const n = name.toLowerCase();
  if (/kirtan/.test(n)) return 'kirtan';
  if (/sound\s*(healing|bath)/.test(n)) return 'sound_healing';
  if (/workshop/.test(n)) return 'workshop';
  const prefix = prefixOf(name);
  if (prefix === 'community') return 'community_event';
  if (prefix === 'class') return 'class';
  if (prefix === 'workshop') return 'workshop';
  return sessionType === 'fitness' ? 'class' : 'event';
}

/** "Donation-Based" and similar in the session name. */
export const isDonation = (name: string): boolean => /donation/i.test(name);

/** "Community | ..." sessions are free events. */
export const isCommunity = (name: string): boolean => prefixOf(name) === 'community';
