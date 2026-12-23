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
  /** "true" adds first_class to follow-up events; "log" only logs the check; anything else is off. */
  FIRST_CLASS_PROPS?: string;
  /** "true" adds show_radiant_day to follow-up events; "log" only logs the decision; anything else is off. */
  RADIANT_DAY_PROPS?: string;
  /** Days after which a guest may be shown the Radiant Day block again. "0" or empty means never again. */
  RADIANT_DAY_REPEAT_DAYS?: string;
  /** Klaviyo flow id of the post-class email, used to recognise its delivered emails. */
  FEEDBACK_FLOW_ID?: string;
  /** Low-score alert (any rating of 1 or 2). "true" = email to Viva and Klaviyo event, "email" = email only, "log" = log only, anything else = off. */
  LOW_FEEDBACK_ALERT?: string;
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
  /** Test only: opens /feedback/test-link. Set while testing, then delete. */
  FEEDBACK_ADMIN_SECRET?: string;
  /** Apps Script web app address that adds feedback rows to the sheet (no Google key needed). Optional. */
  SHEET_WEBHOOK_URL?: string;
  /** Shared password the Apps Script checks. Set the same value in the script properties as SHEET_KEY. */
  SHEET_WEBHOOK_KEY?: string;
  /** Google service account key file contents (JSON). Optional: without it feedback stays in KV only. */
  GOOGLE_SERVICE_ACCOUNT_JSON?: string;
  /** Id of the Google Sheet that receives feedback rows (the long id in its URL). */
  GOOGLE_SHEET_ID?: string;
  /** Tab name for feedback rows. Defaults to Feedback. */
  GOOGLE_SHEET_TAB?: string;
}

export const isTrue = (v: string | undefined): boolean => (v ?? '').toLowerCase() === 'true';
