// Exact response types for the Momence API v2 endpoints this Worker reads.
// Source: https://static.momence.com/schema/api-v2-schema.yaml (read 2026-12-02), see PLAN.md "Schema findings".
// Only the fields the Worker uses are listed. Required fields in the schema are non-optional here.
// The webhook payloads are NOT in the schema (PLAN.md G1, G2), so that reader stays tolerant.

export interface Paginated<T> {
  pagination: { page: number; pageSize: number; totalCount: number; sortBy?: string; sortOrder?: 'ASC' | 'DESC' };
  payload: T[];
}

/** HostTeacherDto and MemberTeacherDto. */
export interface TeacherDto {
  id: number;
  firstName: string;
  lastName: string;
}

export interface LocationDto {
  id: number;
  name: string;
}

/** GET /host/sessions/{id}. A bare object. It has NO `type` field (PLAN.md conflict C1). */
export interface HostSessionDetailDto {
  id: number;
  name: string;
  startsAt: string;
  endsAt: string;
  teacher: TeacherDto | null;
  isCancelled: boolean;
  inPersonLocation: LocationDto | null;
}

/** One item of GET /host/sessions. The only session response that has `type`. */
export interface HostSessionDto {
  id: number;
  name: string;
  type: string;
  startsAt: string;
  endsAt: string;
  teacher: TeacherDto | null;
  isCancelled: boolean;
  isDraft: boolean;
  inPersonLocation: LocationDto | null;
}

/** GET /host/members/{id}, and each item of GET /host/members. */
export interface HostMemberDto {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string | null;
}

/** MemberInfoDto, nested in bookings and payment transactions. */
export interface MemberInfoDto {
  id: number;
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string | null;
}

/** One item of GET /host/sessions/{id}/bookings. */
export interface HostSessionBookingDto {
  id: number;
  member: MemberInfoDto;
  checkedIn: boolean;
  ticketsBought: number;
  createdAt: string;
  cancelledAt: string | null;
}

export interface HostSaleItemDto {
  itemType: string;
  itemName: string;
  quantity: number;
  /** Present when the item is a session booking. */
  session?: { id: number } | null;
  targetMember?: { id: number } | null;
  unitPriceExcludingTaxInCurrency?: string;
  unitTaxAmountInCurrency?: string;
}

/** GET /host/payment-transactions/{id}. Money amounts are decimal strings. */
export interface HostPaymentTransactionDto {
  id: number;
  payingMember: MemberInfoDto;
  paymentStatus: 'succeeded' | 'failed' | 'pending' | 'voided' | 'unpaid' | 'incomplete';
  currency: string;
  priceExcludingVatInCurrency: string;
  paidInCurrency: string;
  vatAmountInCurrency: string;
  paymentSource: string;
  purchaseType: string;
  sales: { id: number; saleDate: string; items: HostSaleItemDto[] }[];
  transactionItems?: { paymentMethod: string; paymentStatus: string }[];
  refunds: { id: number }[];
  createdAt: string;
}

// ---- Internal shapes used by the rest of the Worker ----

export const UNKNOWN_SESSION_TYPE = 'unknown';

export interface SessionInfo {
  id: number;
  name: string;
  /** Lowercase Momence type, or "unknown" when only the detail endpoint was read. */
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

export interface BookingInfo {
  id: number;
  memberId: number;
  checkedIn: boolean;
  cancelled: boolean;
}

export interface PaymentInfo {
  id: number;
  memberId: number;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  status: string;
  currency: string;
  paidInCurrency: number;
  priceExcludingVatInCurrency: number;
  vatAmountInCurrency: number;
  purchaseType: string;
  paymentSource: string;
  itemNames: string[];
  itemTypes: string[];
  /** Payment methods used, for example stripe, membership, classpass, free. */
  paymentMethods: string[];
  sessionIds: number[];
  targetMemberIds: number[];
  /** Number of sale items in the whole transaction. */
  itemCount: number;
  /** One entry per session booking in the transaction. Prices are decimal amounts excluding tax, or null. */
  sessionItems: { sessionId: number; targetMemberId: number; unitPrice: number | null; unitTax: number | null }[];
  refunded: boolean;
  createdAt: string;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const teacherName = (t: TeacherDto | null | undefined): string | null =>
  t ? [str(t.firstName), str(t.lastName)].filter(Boolean).join(' ') || null : null;

export function readSessionDetail(s: HostSessionDetailDto): SessionInfo {
  return {
    id: s.id,
    name: str(s.name) ?? 'Unnamed session',
    type: UNKNOWN_SESSION_TYPE,
    startsAt: s.startsAt,
    endsAt: str(s.endsAt),
    teacherName: teacherName(s.teacher),
    locationName: str(s.inPersonLocation?.name),
  };
}

export function readSessionListItem(s: HostSessionDto): SessionInfo {
  return { ...readSessionDetail(s), type: str(s.type)?.toLowerCase() ?? UNKNOWN_SESSION_TYPE };
}

/**
 * session-created and session-updated webhook payloads. Their fields are not in the schema (PLAN.md G2),
 * so this accepts `id` or `sessionId` and returns null unless a name and a type are both present.
 */
export function readSessionWebhook(p: Record<string, any>): SessionInfo | null {
  const id = Number(p.id ?? p.sessionId);
  const name = str(p.name);
  const type = str(p.type)?.toLowerCase();
  if (!Number.isFinite(id) || !name || !type) return null;
  return {
    id,
    name,
    type,
    startsAt: str(p.startsAt) ?? '',
    endsAt: str(p.endsAt),
    teacherName: teacherName(p.teacher),
    locationName: str(p.inPersonLocation?.name),
  };
}

export function readMember(m: HostMemberDto): MemberInfo {
  return { id: m.id, email: str(m.email)?.toLowerCase() ?? null, firstName: str(m.firstName), lastName: str(m.lastName) };
}

export function readBooking(b: HostSessionBookingDto): BookingInfo {
  return { id: b.id, memberId: b.member.id, checkedIn: b.checkedIn, cancelled: b.cancelledAt !== null };
}

const num = (v: string): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

export function readPaymentTransaction(t: HostPaymentTransactionDto): PaymentInfo {
  const items = t.sales.flatMap((s) => s.items);
  return {
    id: t.id,
    memberId: t.payingMember.id,
    email: str(t.payingMember.email)?.toLowerCase() ?? null,
    firstName: str(t.payingMember.firstName),
    lastName: str(t.payingMember.lastName),
    status: t.paymentStatus,
    currency: t.currency,
    paidInCurrency: num(t.paidInCurrency),
    priceExcludingVatInCurrency: num(t.priceExcludingVatInCurrency),
    vatAmountInCurrency: num(t.vatAmountInCurrency),
    purchaseType: t.purchaseType,
    paymentSource: t.paymentSource,
    itemNames: items.map((i) => i.itemName),
    itemTypes: [...new Set(items.map((i) => i.itemType))],
    paymentMethods: [...new Set((t.transactionItems ?? []).map((i) => i.paymentMethod))],
    sessionIds: [...new Set(items.map((i) => i.session?.id).filter((x): x is number => typeof x === 'number'))],
    targetMemberIds: [...new Set(items.map((i) => i.targetMember?.id).filter((x): x is number => typeof x === 'number'))],
    itemCount: items.length,
    sessionItems: items
      .filter((i) => typeof i.session?.id === 'number' && typeof i.targetMember?.id === 'number')
      .map((i) => ({
        sessionId: i.session!.id,
        targetMemberId: i.targetMember!.id,
        unitPrice: i.unitPriceExcludingTaxInCurrency !== undefined ? num(i.unitPriceExcludingTaxInCurrency) : null,
        unitTax: i.unitTaxAmountInCurrency !== undefined ? num(i.unitTaxAmountInCurrency) : null,
      })),
    refunded: t.refunds.length > 0,
    createdAt: t.createdAt,
  };
}
