// Defensive readers for Momence API responses. The docs did not render response schemas,
// so these accept several likely shapes. PLAN.md phase 1: replace with exact types taken
// from https://static.momence.com/schema/api-v2-schema.yaml and real responses.

export interface SessionInfo {
  id: number;
  name: string;
  type: string;
  startsAt: string;
  endsAt: string | null;
  teacherName: string | null;
  locationName: string | null;
}

export interface MemberInfo {
  id: number;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
}

/** Many APIs wrap the object. Unwrap the common envelopes. */
export function unwrap(raw: any): any {
  if (raw && typeof raw === 'object') {
    if (raw.payload && typeof raw.payload === 'object' && !Array.isArray(raw.payload)) return raw.payload;
    if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) return raw.data;
  }
  return raw;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function toSessionInfo(raw: any, fallbackId: number): SessionInfo {
  const s = unwrap(raw) ?? {};
  const t = s.teacher ?? null;
  const teacherName = t ? [str(t.firstName), str(t.lastName)].filter(Boolean).join(' ') || null : null;
  return {
    id: Number(s.id ?? s.sessionId ?? fallbackId),
    name: str(s.name) ?? 'Unnamed session',
    type: (str(s.type) ?? 'unknown').toLowerCase(),
    startsAt: str(s.startsAt) ?? '',
    endsAt: str(s.endsAt),
    teacherName,
    locationName: str(s.inPersonLocation?.name) ?? str(s.location?.name),
  };
}

export function toMemberInfo(raw: any, fallbackId: number): MemberInfo {
  const m = unwrap(raw) ?? {};
  return {
    id: Number(m.id ?? m.memberId ?? fallbackId),
    email: str(m.email)?.toLowerCase() ?? null,
    firstName: str(m.firstName),
    lastName: str(m.lastName),
  };
}
