# ra-class-attendance

Cloudflare Worker for Radiantly Alive (RA). It receives Momence API v2 outgoing webhooks and sends the activity to Klaviyo as events and profile updates, so segments and flows can be built from real attendance data. A cron job also sends a follow-up event after each class for the post-class email.

Status (2026-12-02): LIVE (`DRY_RUN="false"`). Typechecks, 94 tests pass. Current status, open gaps, decisions and next steps are in `PLAN.md`.

## How it works

```
Momence outgoing webhook  ->  Worker /webhooks/momence
   verify x-webhook-secret, ignore repeats (KV), look up session and member in the Momence API
   -> Klaviyo: event on the person's profile (and a profile create or update)

Cron, every 30 minutes    ->  Worker followup job
   sessions that ended 60 minutes to 3 hours ago, each checked-in booking
   -> Klaviyo: "Class Follow-up Due" event (the post-class email flow triggers on it)
```

Webhooks carry ids only, so the Worker calls the Momence API for the class name, type and the person's email. If anything fails it returns 500 and Momence retries. Klaviyo `unique_id` values (`<event>:<bookingId>`) make retries harmless.

## The customer journey, as it actually runs

Status key: **LIVE** = running now. **DRAFT** = built, cannot send. **NOT BUILT** = planned only.

| Step | What happens | Who does it | Status |
|---|---|---|---|
| 1. Booking | A person books a class in Momence. Momence sends `member-assigned` and `session-booked` (and `payment-transaction-succeeded` if they paid). | Momence | LIVE |
| 2. Events to Klaviyo | The Worker creates or updates the profile (email and name only) and sends `Session Booked` (and `Payment Succeeded`) with the class name, type, start time in Bali time, teacher and location. | This Worker | LIVE |
| 3. Subscription | About 2 to 8 seconds after booking, Klaviyo adds the person to email marketing and to the list "Physical Payment \| Client", and sets the profile property `Event Name`. This comes from a Klaviyo form (id `TnVzv8`), **not** from this Worker. Who owns that form is still to be confirmed. | Klaviyo form | LIVE |
| 4. Check-in | Staff check the person in at class. The Worker sends `Session Checked In`. | Momence, this Worker | LIVE |
| 5. Class ends | Every 30 minutes the Worker finds classes that ended 60 minutes to 3 hours ago and sends `Class Follow-up Due` for each checked-in person, with a private feedback link when configured. This is 60 to 90 minutes after the class. | This Worker (cron) | LIVE |
| 6. Post-class email | The flow "RA Post-Class Thank You" (Klaviyo id `SSy4dx`) is triggered by `Class Follow-up Due` and sends a thank-you from marketing@radiantlyalive.com (reply-to info@radiantlyalive.com), subject "How do you feel after class?", with a button to https://www.radiantlyalive.com/classes. At most one per person per day. Only subscribed profiles receive it. | Klaviyo flow | **DRAFT** (setting it live needs an explicit yes) |
| 7. Reply | The person replies and the reply lands in the info inbox. | People | Needs the inbox to be monitored |
| 8. Other activity | Cancellations, no-shows (about 2 hours after class ends), membership changes and payments are sent as events too. | This Worker | LIVE |
| 9. Segments and class lists | Per-class segments from the events, and class lists. | Klaviyo | NOT BUILT (lists deferred) |

```
Book -> [Momence webhooks] -> Worker -> Klaviyo events (Session Booked, Payment Succeeded)
                                     \-> (separate) Klaviyo form subscribes the person
Check in -> Worker -> Session Checked In
Class ends -> cron every 30 min -> Class Follow-up Due -> flow (DRAFT) -> thank-you email -> reply to info@
```

Real timings seen on 2026-12-02: a booking arrived at the Worker and in Klaviyo within about a second, the form subscribed the person 2 to 8 seconds later, and the first follow-up run sent 32 events for classes that had ended in the previous three hours.

## Feedback form

The follow-up event carries `feedback_url`, a private link per booking to a form the Worker serves at `/feedback` (ratings plus two open questions). Answers are stored in KV (`feedback:<bookingId>`) with booking id, member id and first name. Each answer is also appended as a row to a Google Sheet through the Sheets API (service account), retried by the cron if Google fails. Needs the secrets `FEEDBACK_SIGNING_SECRET`, `GOOGLE_SERVICE_ACCOUNT_JSON`, `GOOGLE_SHEET_ID`. Details in `PLAN.md`.

## What is sent to Klaviyo

Full names and properties are in `docs/EVENT_MAP.md`.

| Source | Klaviyo metrics |
|---|---|
| Booking webhooks | Session Booked, Session Booking Cancelled, Session Checked In, Session No Show |
| Membership webhooks (7) | Membership Activated, Frozen, Unfrozen, Renewal Failed, and so on |
| Payment webhooks (3) | Payment Succeeded, Payment Pending, Payment Failed (with amount and currency) |
| Member webhooks | Profile create or update only, no event |
| Cron job | Class Follow-up Due |

## What it never does

- It never subscribes anyone to marketing. Adding a profile or sending an event is not consent.
- It never creates or changes Klaviyo lists, flows or campaigns. Class lists are deferred (events plus segments are enough for now).
- It never logs emails, names or phone numbers. Logs hold ids only.

## Configuration

Plain settings live in `wrangler.jsonc`. No secrets are in that file.

| Setting | Value now | Meaning |
|---|---|---|
| `DRY_RUN` | `"false"` | `"true"` sends nothing to Klaviyo. Changing it needs an explicit yes. |
| `CLASS_SESSION_TYPES` | `fitness,special-event-new` | Session types treated as classes. |
| `AUTO_CREATE_LISTS` | `"false"` | The Worker never creates lists. |
| `SIGNATURE_MODE` | `"log"` | A signature mismatch is logged but accepted. The secret header already authenticates requests. See gap G1 in `PLAN.md`. |
| `KLAVIYO_REVISION`, `MOMENCE_BASE_URL` | see file | API versions and base URL. |

Secrets are set in the Cloudflare dashboard (Workers & Pages, this Worker, Settings, Variables and Secrets). Their names are in `.dev.vars.example`: `MOMENCE_CLIENT_ID`, `MOMENCE_CLIENT_SECRET`, `MOMENCE_USERNAME`, `MOMENCE_PASSWORD`, `MOMENCE_WEBHOOK_SECRET`, `KLAVIYO_PRIVATE_KEY`, and optionally `FEEDBACK_SIGNING_SECRET` (feedback links). Never put a secret in code, logs, commits or chat.

## Where things are

| Path | What it is |
|---|---|
| `PLAN.md` | Status, verified API facts, open gaps, decisions, phases, next steps. Start here. |
| `CLAUDE.md` | Working rules for any Claude Code session in this repo. |
| `docs/EVENT_MAP.md` | Klaviyo event names and properties (decision D1, approved by Rafa). |
| `docs/PAYMENT_TYPE.md` | Proposal for `payment_type`, `payment_method`, `amount_paid` on session events (waiting for Rafa). |
| `docs/CLASS_LISTS.md` | Class list allowlist proposal (D2), deferred. |
| `src/index.ts` | Entry: `/webhooks/momence`, `/health`, and the cron trigger. |
| `src/events.ts` | The single place Klaviyo metric names and event builders live. |
| `src/handlers/process.ts` | Turns a verified webhook into Klaviyo calls. |
| `src/handlers/followup.ts` | Cron job that sends `Class Follow-up Due`. |
| `src/handlers/reconcile.ts` | Check-in safety net. Not implemented yet (phase 3). |
| `src/momence/` | Webhook parsing, API client, exact response types (`shape.ts`), temporary signature diagnostic. |
| `src/klaviyo/` | Klaviyo client and class-list resolution. |
| `src/lib/` | Logging (ids only) and text helpers (Bali time). |
| `test/` | Vitest tests built from the OpenAPI schema examples and real behaviour. |

## Commands

```
npm install
npm run typecheck
npm test
npx wrangler dev                              # local, uses .dev.vars
npx wrangler deploy --dry-run --outdir dist   # build check only, nothing is deployed
```

## Operating notes

- **Health:** `GET /health` returns `{ ok, dryRun }`.
- **Logs:** Cloudflare dashboard, this Worker, Logs (observability is on). Look for `webhook_processed`, `webhook_rejected`, `followup_run`, `signature_mismatch_logged_only`.
- **KV (`STATE`) keys:** `momence:token`, `seen:<requestId>` (de-dupe), `session:<id>` (session cache), `followup:<bookingId>` (follow-up already sent), `feedback:<bookingId>` (submitted answers), `fbmeta:<bookingId>` (form greeting data), `classlist:<slug>` (only if lists are ever enabled).
- **Times:** anything people read is Bali time (WITA, UTC+8). The Klaviyo account time zone currently shows GMT+7.
- **Deploying:** each deploy needs an explicit yes. Secrets set in the dashboard survive a deploy.

## Rules in one place

- No deploy, no `DRY_RUN` change, no Klaviyo list, flow or campaign change, and no Momence setting change without an explicit yes for that specific step. Saving and publishing are separate confirmations.
- Decisions D1 to D5 in `PLAN.md` belong to Rafa. When two sources disagree, flag it and stop.
- Keep it simple: no framework unless it earns its place.

Full rules are in `CLAUDE.md`.
