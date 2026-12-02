export interface Env {
  STATE: KVNamespace;

  // vars (wrangler.jsonc)
  MOMENCE_BASE_URL: string;
  KLAVIYO_REVISION: string;
  DRY_RUN: string;
  CLASS_SESSION_TYPES: string;
  AUTO_CREATE_LISTS: string;
  SIGNATURE_MODE: string;
  /** "true" adds payment_type, payment_method, amount_paid, payment_currency and class_price to session events. */
  PAYMENT_PROPS: string;
  /** Public base URL of this Worker, used to build the private feedback links. */
  FEEDBACK_BASE_URL: string;

  // secrets (wrangler secret put)
  MOMENCE_CLIENT_ID: string;
  MOMENCE_CLIENT_SECRET: string;
  MOMENCE_USERNAME: string;
  MOMENCE_PASSWORD: string;
  MOMENCE_WEBHOOK_SECRET: string;
  KLAVIYO_PRIVATE_KEY: string;
  /** Signs the private feedback links. Optional: without it no link is made and the form returns 404. */
  FEEDBACK_SIGNING_SECRET?: string;
}

export const isTrue = (v: string | undefined): boolean => (v ?? '').toLowerCase() === 'true';
