// Paid or free on session events. Rules approved by Rafa (relayed by Haidar, 2026-12-02), see docs/PAYMENT_TYPE.md.
import { isCommunity, isDonation } from './classify';

export type PaymentMethod = 'card' | 'membership' | 'classpass' | 'gift_card' | 'cash_or_other' | 'free' | 'unknown';
export type PaymentType = 'paid' | 'free' | 'donation' | 'unknown';

/** What the Worker remembers about a session booking's payment. Ids, amounts and enum values only. */
export interface StoredPayment {
  methods: PaymentMethod[];
  /** Money paid for the whole transaction, set only when the transaction holds a single item. */
  amount: number | null;
  currency: string;
  /** Unit price of the session item, excluding tax, or null. */
  price: number | null;
  tx: number;
}

/** Map a Momence payment method to the approved list. To be confirmed against the payment_shape logs. */
export function normalizeMethod(raw: string): PaymentMethod {
  const m = raw.toLowerCase();
  if (m === 'free') return 'free';
  if (m === 'membership') return 'membership';
  if (m === 'classpass') return 'classpass';
  if (m === 'gift-card') return 'gift_card';
  if (m.startsWith('stripe') || ['paypal', 'xendit', 'yappy', 'scheduled-stripe', 'stripe-reader'].includes(m) || m.startsWith('odin')) return 'card';
  return 'cash_or_other';
}

const PRIORITY: PaymentMethod[] = ['card', 'membership', 'classpass', 'gift_card', 'cash_or_other', 'free'];

export function pickMethod(methods: PaymentMethod[]): PaymentMethod {
  for (const m of PRIORITY) if (methods.includes(m)) return m;
  return 'unknown';
}

/**
 * Properties to add to a session event.
 * Order: donation by name, then Community events are free, then the remembered payment, else unknown.
 * Never guesses free from a missing payment.
 */
export function paymentProps(sessionName: string, stored: StoredPayment | null): Record<string, unknown> {
  let type: PaymentType;
  if (isDonation(sessionName)) type = 'donation';
  else if (isCommunity(sessionName)) type = 'free';
  else if (stored && stored.methods.length > 0) type = stored.methods.every((m) => m === 'free') ? 'free' : 'paid';
  else type = 'unknown';

  const method: PaymentMethod = stored && stored.methods.length > 0 ? pickMethod(stored.methods) : type === 'free' ? 'free' : 'unknown';
  const out: Record<string, unknown> = { payment_type: type, payment_method: method };
  if (stored?.amount !== null && stored?.amount !== undefined) out.amount_paid = stored.amount;
  else if (type === 'free') out.amount_paid = 0;
  if (stored?.currency) out.payment_currency = stored.currency;
  if (stored?.price !== null && stored?.price !== undefined && stored.price > 0) out.class_price = stored.price;
  return out;
}
