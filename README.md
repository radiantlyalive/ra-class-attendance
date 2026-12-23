# ra-class-attendance

Cloudflare Worker for Radiantly Alive (RA). It receives Momence API v2 outgoing webhooks and sends the activity to Klaviyo as events and profile updates, so segments and flows can be built from real attendance data. A cron job also sends a follow-up event after each class for the post-class email.

Status (2026-12-18): LIVE (`DRY_RUN="false"`), Worker version `ce3e71bd`. Typechecks, 104 tests pass. The full journey, production flow and everything inside the Worker are in `docs/JOURNEY.md`. Status, open gaps, decisions and next steps are in `PLAN.md`.

## How it works

```mermaid
flowchart TB
    subgraph A["Booking, class and check-in"]
        direction LR
        G([Guest]) -->|books, pays, attends| M["Momence"]
        M -->|outgoing webhooks| W["Worker<br/>/webhooks/momence"]
        W -->|reads session and member| M
        W -->|events and profile updates| K["Klaviyo"]
        G -.->|booking triggers| F["Klaviyo form TnVzv8"]
        F -.->|subscribes the guest| K
    end

    subgraph B["After class: follow-up, feedback, sheet"]
        direction LR
        CR["Worker cron<br/>every 30 min"] -->|Class Follow-up Due<br/>with feedback_url| K2["Klaviyo"]
        K2 --> FL["Flow SSy4dx"]
        FL -->|email| G2([Guest])
        G2 -->|opens link, sends answers| FB["Worker<br/>/feedback"]
        FB -->|saves| KV[("KV STATE")]
        C["Claude<br/>on request"] -->|reads answers| KV
        C -->|appends rows| S[("Google Sheet<br/>RA Feedback")]
    end

    A --> B
```

Solid arrows are things this Worker does or that run on a schedule. Dotted arrows are done by Klaviyo, not by this Worker. The Worker never subscribes anyone.

Webhooks carry ids only, so the Worker calls the Momence API for the class name, type and the person's email. If anything fails it returns 500 and Momence retries. Klaviyo `unique_id` values (`<event>:<bookingId>`) make retries harmless.

## The customer journey, as it actually runs

Status key: **LIVE** = running now. **MANUAL** = done by a person or by Claude on request. **NOT BUILT** = planned only. The step-by-step version with timings is in `docs/JOURNEY.md`.

| Step | What happens | Who does it | Status |
|---|---|---|---|
| 1. Booking | A person books a class in Momence. Momence sends `member-assigned` and `session-booked` (and `payment-transaction-succeeded` if they paid). | Momence | LIVE |
| 2. Events to Klaviyo | The Worker creates or updates the profile (email and name only) and sends `Session Booked` (and `Payment Succeeded`) with the class name, type, start time in Bali time, teacher and location. | This Worker | LIVE |
| 3. Subscription | About 2 to 8 seconds after booking, Klaviyo adds the person to email marketing and to the list "Physical Payment \| Client", and sets the profile property `Event Name`. This comes from a Klaviyo form (id `TnVzv8`), **not** from this Worker. Who owns that form is still to be confirmed. | Klaviyo form | LIVE |
| 4. Check-in | Staff check the person in at class. The Worker sends `Session Checked In`. | Momence, this Worker | LIVE |
| 5. Class ends | Every 30 minutes the Worker finds classes that ended 60 minutes to 3 hours ago and sends `Class Follow-up Due` for each checked-in person, with a private feedback link when configured. This is 60 to 90 minutes after the class. | This Worker (cron) | LIVE |
| 6. Post-class email | The flow "RA Post-Class Thank You" (Klaviyo id `SSy4dx`) is triggered by `Class Follow-up Due` and sends a thank-you from marketing@radiantlyalive.com (reply-to info@radiantlyalive.com), subject "Two minutes: how was your class?" (since 2026-12-18), preview "Seven quick ratings and an optional note. It helps us improve.", body names the class and teacher, with a button "Tell us how it was" to the person's private feedback form. The email opens with a one-tap rating row (five numbers, "How do you feel after class?"); a number opens the form pre-selected and saves only on "Send my rating". Re-entry is 8 hours. It can also carry a Radiant Day block (OFF, see `docs/RADIANT_DAY.md`). It is a marketing email, so only subscribed profiles receive it. Transactional status was rejected on 2026-12-18 but is **Accepted and on since 2026-12-23** (okayed by Haidar; it bypasses marketing consent, so the Radiant Day offer block stays off for now, see `docs/RADIANT_DAY.md`). | Klaviyo flow | **LIVE** (since 2026-12-09) |
| 7. Feedback form | The guest sees the class, the teacher and the time, rates seven things from 1 to 5 and can write to the teacher. One answer per booking, link valid 14 days. The answer is saved in KV. | This Worker | **LIVE** |
| 8. Feedback sheet | New answers are copied into the Google Sheet "RA Feedback" when someone asks Claude to update it. The Worker cannot write to the sheet itself, because Google blocks service account keys here. | Claude on request | **MANUAL** |
| 9. Reply | The person may reply to the email and the reply lands in the info inbox. | People | Needs the inbox to be monitored |
| 10. Other activity | Cancellations, no-shows (about 2 hours after class ends), membership changes and payments are sent as events too. | This Worker | LIVE |
| 11. Segments and class lists | Per-class segments from the events, and class lists. | Klaviyo | NOT BUILT (lists deferred) |

```mermaid
sequenceDiagram
    autonumber
    actor G as Guest
    participant M as Momence
    participant W as Worker
    participant K as Klaviyo
    participant S as Google Sheet

    G->>M: Books a class (and pays)
    M->>W: member-assigned, session-booked, payment webhooks
    W->>M: Reads session and member
    W->>K: Profile update, Session Booked, Payment Succeeded
    K-->>G: Form TnVzv8 subscribes the guest (2 to 8 s)
    G->>M: Attends, staff check in
    M->>W: session-booking-checked-in
    W->>K: Session Checked In
    Note over W: Class ends. Cron runs every 30 min.
    W->>K: Class Follow-up Due with feedback_url (60 to 90 min after class)
    K->>G: Email "How do you feel after class?"
    G->>W: Taps "Tell us how it was", opens /feedback
    G->>W: Sends ratings and comments
    W->>W: Saves the answer in KV
    W-->>S: Claude copies new answers on request
```


Real timings: a booking arrives at the Worker and in Klaviyo within about a second, the form subscribes the person 2 to 8 seconds later, and the follow-up email arrives within about a minute of the cron run that sends the event, so 60 to 90 minutes after class.

```mermaid
flowchart LR
    A["Booking<br/>t = 0"] --> B["Event in Klaviyo<br/>about 1 s"]
    B --> C["Guest subscribed by the form<br/>2 to 8 s"]
    C --> D["Class and check-in"]
    D --> E["Class ends"]
    E --> F["+60 min<br/>event becomes due"]
    F --> G["Next cron run at :00 or :30<br/>Worker sends the event"]
    G --> H["Within about 1 min<br/>email arrives"]
    H --> I["Feedback link works<br/>14 days after class"]
```

The feedback link goes through these states:

```mermaid
stateDiagram-v2
    [*] --> Issued: follow-up event sent with feedback_url
    Issued --> Answered: guest submits at least one answer
    Issued --> Expired: 14 days after class end
    Answered --> Answered: link reopened, shows "We already have your feedback"
    Expired --> [*]
    Answered --> [*]
```

## Feedback form

The follow-up event carries `feedback_url`, a private link per booking to a form the Worker serves at `/feedback`. It shows the class, the teacher and the start time, seven 1 to 5 ratings and two open questions (wording in `src/feedback/questions.ts`). The link is signed, holds ids only and works for 14 days. One answer per booking, saved in KV as `feedback:<bookingId>` with booking id, member id and first name. The Google Sheet is filled by hand: ask Claude to "update the sheet". The Worker's own sheet writer (`src/feedback/sheets.ts`) posts each answer to a Google Apps Script web app (`apps-script/Code.gs`, setup in `docs/SHEET_APPS_SCRIPT.md`, no Google key needed). It is ON (secrets `SHEET_WEBHOOK_URL` and `SHEET_WEBHOOK_KEY` are set, tested 2026-12-18). The Sheets API route is also in the code but Google blocks the key it needs. Test only: `/feedback/test-link?key=<FEEDBACK_ADMIN_SECRET>` opens the form for a fake booking. Details in `docs/JOURNEY.md` and `PLAN.md`. The Radiant Day offer block, its flowchart and the go-live plan are in `docs/RADIANT_DAY.md`.

## What is sent to Klaviyo

Full names and properties are in `docs/EVENT_MAP.md`.

| Source | Klaviyo metrics |
|---|---|
| Booking webhooks | Session Booked, Session Booking Cancelled, Session Checked In, Session No Show |
| Membership webhooks (7) | Membership Activated, Frozen, Unfrozen, Renewal Failed, and so on |
| Payment webhooks (3) | Payment Succeeded, Payment Pending, Payment Failed (with amount and currency) |
| Member webhooks | Profile create or update only, no event |
| Cron job | Class Follow-up Due (with `feedback_url`) |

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
| `PAYMENT_PROPS` | `"true"` | Adds `payment_type`, `payment_method`, `amount_paid`, `payment_currency` and `class_price` to session events. ON since 2026-12-23. |
| `RADIANT_DAY_PROPS` | `"false"` | `"true"` adds `show_radiant_day` to follow-up events for guests not yet shown the Radiant Day block. OFF until approved. `"log"` only logs. |
| `RADIANT_DAY_REPEAT_DAYS` | `"0"` | Days before the block may be shown again. `0` means never again. |
| `FEEDBACK_BASE_URL` | the Worker URL | Base of the private feedback links. |
| `GOOGLE_SHEET_TAB` | `"Feedback"` | Tab for the sheet writer (OFF without the Google secrets). |
| `KLAVIYO_REVISION`, `MOMENCE_BASE_URL` | see file | API versions and base URL. |

Secrets are set in the Cloudflare dashboard (Workers & Pages, this Worker, Settings, Variables and Secrets). Their names are in `.dev.vars.example`: `MOMENCE_CLIENT_ID`, `MOMENCE_CLIENT_SECRET`, `MOMENCE_USERNAME`, `MOMENCE_PASSWORD`, `MOMENCE_WEBHOOK_SECRET`, `KLAVIYO_PRIVATE_KEY`, `FEEDBACK_SIGNING_SECRET` (signs the feedback links) and, for testing only, `FEEDBACK_ADMIN_SECRET`. `GOOGLE_SERVICE_ACCOUNT_JSON` and `GOOGLE_SHEET_ID` are optional and not set. Add secrets to this Worker (`ra-class-attendance`), not another one. Never put a secret in code, logs, commits or chat.

## Where things are

| Path | What it is |
|---|---|
| `PLAN.md` | Status, verified API facts, open gaps, decisions, phases, next steps. Start here. |
| `docs/JOURNEY.md` | The guest journey, the production flow with timings, and everything inside the Worker, as it runs today. |
| `docs/RECEPTION_EMAIL_CHECK.md` | One page for reception: check new guests' emails and fix the bounced list. |
| `docs/SHEET_APPS_SCRIPT.md`, `apps-script/Code.gs` | The Apps Script that lets the Worker add feedback rows to the sheet without a Google key. |
| `docs/FEEDBACK_PLAYBOOK.md` | How to get more guests to answer: baseline numbers, what changed, what teachers say, how to read results. |
| `CLAUDE.md` | Working rules for any Claude Code session in this repo. |
| `docs/EVENT_MAP.md` | Klaviyo event names and properties (decision D1, approved by Rafa). |
| `docs/PAYMENT_TYPE.md` | `payment_type`, `payment_method`, `amount_paid` on session events (built, OFF). |
| `docs/CLASS_LISTS.md` | Class list allowlist proposal (D2), deferred. |
| `src/index.ts` | Entry: `/webhooks/momence`, `/health`, `/feedback`, `/feedback/test-link`, and the cron trigger. |
| `src/events.ts` | The single place Klaviyo metric names and event builders live. |
| `src/handlers/process.ts` | Turns a verified webhook into Klaviyo calls. |
| `src/handlers/followup.ts` | Cron job that sends `Class Follow-up Due` with the feedback link. |
| `src/handlers/paymentprops.ts` | Remembers payments and adds payment properties (OFF). |
| `src/feedback/` | The feedback form: page, questions, storage, handler, and the Google Sheets writer (OFF). |
| `src/handlers/reconcile.ts` | Check-in safety net. Not implemented yet (phase 3). |
| `src/momence/` | Webhook parsing, API client, exact response types (`shape.ts`), temporary signature diagnostic. |
| `src/klaviyo/` | Klaviyo client and class-list resolution. |
| `src/lib/` | Logging (ids only), text helpers (Bali time), class type and payment rules, signed feedback tokens. |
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
- **Logs:** Cloudflare dashboard, this Worker, Logs (observability is on). Look for `webhook_processed`, `webhook_rejected`, `webhook_failed`, `followup_run`, `feedback_submitted`, `session_unavailable`, `signature_mismatch_logged_only`.
- **KV (`STATE`) keys:** `momence:token`, `seen:<requestId>` (de-dupe), `session:<id>` (session cache), `followup:<bookingId>` (follow-up already sent), `pay:<memberId>:<sessionId>` (payment paired with a booking), `book:` and `paytx:` (bookings and payments waiting to be paired), `feedback:<bookingId>` (submitted answers), `fbmeta:<bookingId>` (form greeting data), `fbpending:` and `fbsheet:` (sheet writer, OFF), `classlist:<slug>` (only if lists are ever enabled). Lifetimes are in `docs/JOURNEY.md`.
- **Times:** anything people read is Bali time (WITA, UTC+8). The Klaviyo account time zone currently shows GMT+7.
- **Deploying:** each deploy needs an explicit yes. Secrets set in the dashboard survive a deploy.

## Rules in one place

- No deploy, no `DRY_RUN` change, no Klaviyo list, flow or campaign change, and no Momence setting change without an explicit yes for that specific step. Saving and publishing are separate confirmations.
- Decisions D1 to D5 in `PLAN.md` belong to Rafa. When two sources disagree, flag it and stop.
- Keep it simple: no framework unless it earns its place.

Full rules are in `CLAUDE.md`.
