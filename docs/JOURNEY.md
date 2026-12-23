# Journey and production flow (state on 2026-12-18, updated later the same day)

One page that shows what a guest goes through, what runs in production, and what is inside the Worker. It describes what is live now. Decisions and history are in `PLAN.md`. Event names and properties are in `EVENT_MAP.md`.

Status key: **LIVE** runs now. **OFF** built but switched off. **MANUAL** done by a person or by Claude on request. **NOT BUILT** planned only.

## 1. The whole flow in one picture

```
Guest books in Momence (embedded plugin on Squarespace, then the Momence class page)
   |
   +--> Momence outgoing webhooks ---> Worker POST /webhooks/momence
   |        verify x-webhook-secret, ignore repeats, read session + member from the Momence API
   |        ---> Klaviyo events: Session Booked, Payment Succeeded, ...   (profile created or updated)
   |
   +--> Klaviyo form TnVzv8 (not this Worker) subscribes the guest to email marketing and to the
        list "Physical Payment | Client", and sets the profile property Event Name

Staff check the guest in ---> Momence webhook ---> Worker ---> Klaviyo: Session Checked In

Class ends
   |
   +--> Cron every 30 min (Worker): classes that ended 60 min to 3 h ago, each checked-in booking
        ---> Klaviyo event "Class Follow-up Due" with a private feedback_url
              ---> Flow "RA Post-Class Thank You" (SSy4dx) sends the email
                    ---> Guest taps "Tell us how it was" ---> Worker GET /feedback?t=<token>
                          ---> Guest submits ---> Worker POST /feedback ---> stored in KV
                                ---> Google Sheet "RA Feedback" (MANUAL, see section 6)
```

## 2. The guest journey, step by step

| # | Guest sees or does | What happens behind it | Who runs it | Status |
|---|---|---|---|---|
| 1 | Picks a class on the website. The Momence plugin on Squarespace opens the class page on the Momence domain, and the guest books and pays or uses a pass. | Momence sends `member-assigned`, `session-booked`, and `payment-transaction-succeeded` when money moved. The payment message arrives about 11 s before the booking. | Momence | LIVE |
| 2 | Nothing visible. | The Worker creates or updates the Klaviyo profile (email, first and last name) and sends `Session Booked` (and `Payment Succeeded`) with class name, class type, session type, start time in Bali time, teacher and location. Seen live: about 1 s from booking to Klaviyo. | Worker | LIVE |
| 3 | Nothing visible, or a confirmation depending on the form. | About 2 to 8 s after booking (one case took about 50 s), Klaviyo subscribes the guest to email marketing and to the list "Physical Payment \| Client". This is the Klaviyo form `TnVzv8`, not the Worker. The Worker never subscribes anyone. Who owns that form is still unconfirmed. | Klaviyo form | LIVE |
| 4 | Attends class and is checked in by staff. | Momence sends `session-booking-checked-in`. The Worker sends `Session Checked In`. | Momence, Worker | LIVE |
| 5 | Nothing visible. | Cron job, every 30 min (at :00 and :30). For each class that ended between 60 min and 3 h ago, for each checked-in, not cancelled booking, the Worker sends `Class Follow-up Due` once (KV mark plus Klaviyo unique id). The event carries `feedback_url`. | Worker (cron) | LIVE |
| 6 | Receives the email "Two minutes: how was your class?" (changed 2026-12-18 from "How do you feel after class?"; sender marketing@radiantlyalive.com, reply-to info@radiantlyalive.com, preview "Seven quick ratings and an optional note. It helps us improve."). The body now names the class and the teacher. It arrives within about a minute of the cron run, so 60 to 90 min after class. At most one email per person per day. | Klaviyo flow `SSy4dx`. It is a marketing email, so only profiles subscribed to email marketing receive it. Transactional status was applied for and rejected (reported by Haidar, 2026-12-18). | Klaviyo | LIVE (marketing email) |
| 7 | Taps "Tell us how it was". Sees a form with the class name, the teacher and the start time (Bali time). Seven ratings from 1 to 5 (how they feel after class, the class, the teacher, the way the teacher taught, the studio, the reception, the RA team) and two open questions (message to the teacher, anything else). Every question is optional, at least one answer is needed. | Worker serves `/feedback`. The link is signed (HMAC-SHA256), holds ids and an expiry only, and works for 14 days after class. One submission per booking: a second visit shows "We already have your feedback". | Worker | LIVE |
| 8 | Sees "Thank you". | The answer is saved in KV as `feedback:<bookingId>` (booking id, session id, member id, first name, class, class type, teacher, times, answers). Logged as `feedback_submitted` with ids only. | Worker | LIVE |
| 9 | Nothing visible. | The team reads answers in the Google Sheet "RA Feedback", tab `Feedback`. Claude copies new answers into it when asked. The Worker can write to the sheet through a Google Apps Script web app (`apps-script/Code.gs`, `docs/SHEET_APPS_SCRIPT.md`), which needs no key. It is ON since 2026-12-18 (secrets `SHEET_WEBHOOK_URL` and `SHEET_WEBHOOK_KEY` are set; tested end to end). New answers reach the sheet within seconds, and a failed write is retried by the cron. Claude's manual sync is only a fallback now. The Sheets API route stays blocked by the organisation policy. | Claude on request | MANUAL |
| 10 | The guest may reply to the email. | Replies go to info@radiantlyalive.com. The preview text no longer asks for a reply, but the reply-to address still works. | People | Inbox must be monitored |

Other activity that is also sent to Klaviyo: cancellations (`Session Booking Cancelled`), no-shows (about 2 h after class end), membership changes (seven events) and payments (succeeded, pending, failed).

## 3. Timings

| What | When |
|---|---|
| Booking to Klaviyo event | about 1 s |
| Form subscribes the guest | 2 to 8 s after booking |
| `Class Follow-up Due` event time | class end plus 60 min |
| The Worker sends it | at the first cron run after that time (:00 or :30), up to 3 h after the end if a run is missed |
| Email in the inbox | within about a minute of the cron run, so 60 to 90 min after class |
| Feedback link valid | 14 days after class end |
| Follow-up lookback | classes that ended up to 3 h ago, so a missed run is caught by the next one |

## 4. What is in the Worker

Worker name `ra-class-attendance`, URL `https://ra-class-attendance.muddy-recipe-77c7.workers.dev`. Live version `287d1c65` (deployed 2026-12-23; previous `92cac7bb`, `7fbe1a35`, `f3967c48`, `452b882d`, `413c6179`). Written in TypeScript, 104 tests pass.

### Endpoints

| Method and path | What it does |
|---|---|
| `POST /webhooks/momence` | Receives Momence webhooks. Checks the `x-webhook-secret` header, logs a signature mismatch but accepts it (`SIGNATURE_MODE=log`, gap G1), ignores repeats by request id, enriches from the Momence API, sends to Klaviyo. Returns 500 on a temporary failure so Momence retries. |
| `GET /health` | `{ ok, dryRun }`. |
| `GET /feedback?t=<token>` | The feedback form. Returns 400 for a bad, forged or expired token, and 404 if `FEEDBACK_SIGNING_SECRET` is missing. |
| `POST /feedback` | Saves one answer per booking. Escapes text, caps open answers at 2000 characters. |
| `GET /feedback/test-link?key=<FEEDBACK_ADMIN_SECRET>` | Test only. Redirects to a working form for a fake booking labelled TEST (booking id 9,000,000,000 and up). Returns 404 unless the secret exists and matches. Delete the secret when not testing. |

### Scheduled job (every 30 minutes)

1. `reconcileRecentSessions`: NOT IMPLEMENTED (phase 3). It does nothing today.
2. `sendPostClassFollowUps`: sends `Class Follow-up Due` (section 2, step 5). Writes `fbmeta:<bookingId>` so the form can greet the guest.
3. `flushPendingFeedback`: retries Google Sheet rows queued in `fbpending:`. Does nothing while the Google secrets are not set.

### Webhook handling (`src/handlers/process.ts`)

- Booking events: `Session Booked`, `Session Booking Cancelled`, `Session Checked In`, `Session No Show`. If Momence answers 403 or 404 for the session (a removed session), the Worker logs `session_unavailable`, sends the event with ids only and `session_lookup: "unavailable"`, and returns 200, so there is no endless retry. Other errors still return 500.
- Membership events: seven `Membership ...` events.
- Payment events: `Payment Succeeded`, `Payment Pending`, `Payment Failed` with amount and currency. Each payment is remembered by member and session for 90 days.
- Profile updates: `member-assigned`, `member-updated` and the address events create or update the profile (email, name, address). No event.
- `session-created`, `session-updated` only refresh the session cache.

### Properties added to events

- Every session event and the follow-up event carry `class_type`: `class`, `community_event`, `workshop`, `sound_healing`, `kirtan` or `event`, worked out from the class name (rules in `src/lib/classify.ts`).
- `payment_type`, `payment_method`, `amount_paid`, `payment_currency`, `class_price` are ON since 2026-12-23 (`PAYMENT_PROPS="true"`). A `Session Booked` event can say `unknown` when its payment is saved a moment later; check-in and follow-up events carry the paired value.
- `feedback_url` is on `Class Follow-up Due`.

### Configuration (`wrangler.jsonc`)

| Setting | Value | Meaning |
|---|---|---|
| `DRY_RUN` | `"false"` | Live. `"true"` sends nothing to Klaviyo. |
| `CLASS_SESSION_TYPES` | `fitness,special-event-new` | Types treated as classes (only matters for class lists, which are OFF). |
| `AUTO_CREATE_LISTS` | `"false"` | The Worker never creates lists. |
| `SIGNATURE_MODE` | `"log"` | Mismatch logged, request accepted. |
| `PAYMENT_PROPS` | `"true"` | Payment properties on session events are ON (since 2026-12-23). |
| `FEEDBACK_BASE_URL` | the Worker URL | Used to build feedback links. |
| `GOOGLE_SHEET_TAB` | `"Feedback"` | Tab name for the sheet writer. |
| `KLAVIYO_REVISION`, `MOMENCE_BASE_URL` | see file | API version and base URL. |

### Secrets set in Cloudflare (names only)

`MOMENCE_CLIENT_ID`, `MOMENCE_CLIENT_SECRET`, `MOMENCE_USERNAME`, `MOMENCE_PASSWORD` (the shared marketing account), `MOMENCE_WEBHOOK_SECRET`, `KLAVIYO_PRIVATE_KEY`, `FEEDBACK_SIGNING_SECRET`, `FEEDBACK_ADMIN_SECRET` (test only, delete when done). `GOOGLE_SERVICE_ACCOUNT_JSON` and `GOOGLE_SHEET_ID` are NOT set.

### KV namespace `STATE`

| Key | Holds | Lives |
|---|---|---|
| `momence:token` | Momence access token | until it expires |
| `seen:<requestId>` | Webhook already processed | 7 days |
| `session:<id>` | Session name, type, times, teacher | 7 days |
| `followup:<bookingId>` | Follow-up already sent | 3 days |
| `pay:<memberId>:<sessionId>` | Payment paired with a booking, remembered for later events | 90 days |
| `book:<memberId>:<sessionId>` and `paytx:<memberId>:<transactionId>` | A booking and a session payment, with their arrival time, waiting to be paired | 90 days |
| `fbmeta:<bookingId>` | First name, class, teacher, times for the form | 30 days |
| `feedback:<bookingId>` | The submitted answer (source of truth) | no expiry |
| `fbpending:<bookingId>`, `fbsheet:<bookingId>` | Sheet retry queue and "written" mark (used only if the sheet writer is on) | until cleared |
| `google:token` | Google access token (only if the sheet writer is on) | about 50 min |
| `classlist:<slug>` | Class list mapping (only if lists are ever enabled) | none today |

### Logs (Cloudflare, observability on; ids only, never emails, names or phone numbers)

`webhook_processed`, `webhook_rejected`, `webhook_failed`, `followup_run` (sessions, sent, skipped, failedSessions), `followup_session_failed`, `session_unavailable`, `feedback_submitted`, `feedback_sheet_failed`, `feedback_test_link`, `payment_shape`, `booking_seen`, `signature_mismatch_logged_only`.

## 5. What lives in Klaviyo, not in the Worker

| Thing | Id or name | Notes |
|---|---|---|
| Metric `Class Follow-up Due` | `UcvpLm` | Trigger of the flow. |
| Metrics `Session Booked`, `Session Checked In`, `Payment Succeeded` | `RVduyq`, `S8YKe2`, `Yu4tDy` | Events from the Worker (API integration). |
| Flow "RA Post-Class Thank You" | `SSy4dx`, LIVE since 2026-12-09 | One email action, re-entry once per day, smart sending off, UTM tracking on (`utm_campaign` class-followup-due). |
| Email template | `UQwAHA` (the flow's own copy of the v2 template `SEnbAi`, since 2026-12-18) | Names the class and teacher from the event (`session_name`, `teacher_name`), says it takes two minutes, then the button "Tell us how it was" links to `{{ event.feedback_url }}` (classes page as fallback). The schedule is a text link under the button. Older copies: `SfwZAU` (previous flow copy, for rollback) and `UnFUJZ` (library). |
| Transactional status | Rejected 2026-12-18 (reported by Haidar). **Accepted and switched on 2026-12-23** (API read-back `transactional: true`; Haidar okayed it for the feedback email) | The email bypasses marketing consent, so guests who are not subscribed can now receive it. Rafa has not been told yet (D4). The Radiant Day offer block must stay off while it is transactional, until Haidar and Rafa decide. |
| Form `TnVzv8` | owner unconfirmed | Subscribes guests and sets `Event Name`. |
| List "Physical Payment \| Client" | `Uv6ux7` | Filled by the form, not by the Worker. |

## 6. The Google Sheet

Sheet "RA Feedback", tab `Feedback`, 18 columns (headers in `src/feedback/sheets.ts`): time, booking id, session id, member id, first name, class, class type, teacher, class start, seven ratings, two texts. It is filled by Claude: on request, or by the daily scheduled task `trig_014dCH7oEPD89WaPUbu1ZqeQ` (23:07 Bali). That task was created without connectors, so it does nothing until the Klaviyo and Google Sheets connectors are added to it at claude.ai/code/routines. On request Claude reads the stored answers (KV `feedback:`), skips booking ids already in the sheet and test records, and appends the new rows. The Worker's own sheet writer is built and tested but OFF, because Google blocks service account keys in this organisation (policy `iam.disableServiceAccountKeyCreation`). Options if it must be automatic: a Google Apps Script web app that the Worker posts to, or a Zapier Zap. Both need a Worker change and a deploy yes.

A second tab, `Bounced emails`, lists the guests whose post-class email bounced (82 on 2026-12-18) with empty columns `corrected_email` and `fixed_in_momence` for reception. The daily task appends new bounces and never overwrites those two columns. Procedure: `docs/RECEPTION_EMAIL_CHECK.md`.

## 7. Results so far

| Measure | Value | Date |
|---|---|---|
| Flow emails, 9 to 19 Dec (baseline before the 2026-12-18 changes) | 617 sent, 532 delivered, 85 bounced (13.8%) | 2026-12-19 |
| Opened, clicked, unsubscribed | 44 (8.3%), 9 (1.7%), 2 | 2026-12-19 |
| Feedback answers stored in the Worker | 9 | 2026-12-18 |
| Answers copied into the sheet | 9 (all stored answers, nothing waiting) | 2026-12-18 |
| Ratings so far (7 answers, out of 5) | class, teacher, teaching and team 5.0, reception 4.9, feeling 4.7, studio 4.3 | 2026-12-15 |

The follow-up job sent between about 120 and 130 events a day on busy days (13 and 14 Dec) with no failed sessions and no failed webhooks.

## 8. OFF or not built

- Payment properties on session events: OFF (`PAYMENT_PROPS="false"`). The log analysis (see `docs/PAYMENT_TYPE.md`) found that session payments carry no session id, so a member-and-time pairing was built on 2026-12-18. The first version (bind at booking time) hit a race, so it was rebuilt to pair later, at check-in and follow-up (104 tests pass, details in `docs/PAYMENT_TYPE.md`). Deployed with the properties still OFF. Check the `payment_bound` log lines after a day, then switch the properties on with another deploy.
- Class lists in Klaviyo: deferred. Events plus segments are enough.
- Safety-net reconcile, backfill of past classes: NOT BUILT.
- Webhook signature enforcement (`SIGNATURE_MODE=enforce`): OFF until Momence confirms the scheme.
- Segments per class: NOT BUILT.
- UTM and campaign source on profiles: not captured through the Worker. Momence carries no UTM. It would have to come from Klaviyo's website tracking or a Squarespace script (see `PLAN.md`).

## 9. Open items and who decides

| Item | Owner |
|---|---|
| Question wording of the feedback form, and the new preview text | Rafa |
| Whether feedback emails may go to unsubscribed guests (transactional is on since 2026-12-23, so today they can) and whether the Radiant Day offer may share that email | Rafa |
| Bounce rate 13.8% on the flow email: cause found (new guests with Gmail addresses that do not exist). Reception checks emails (`docs/RECEPTION_EMAIL_CHECK.md`) and corrects the `Bounced emails` tab | Reception, Haidar |
| Add the Klaviyo and Google Sheets connectors to the daily task so it can run | Haidar |
| Check the first events that carry payment properties (check-in and follow-up) and tell Haidar the unknown share | Claude |
| Owner of the Klaviyo form `TnVzv8`, and how attendees opt in (D4) | Abe, Rafa |
| Make the sheet automatic (Apps Script or Zapier) | Haidar decides, then a deploy yes |
| Delete `FEEDBACK_ADMIN_SECRET` in Cloudflare | Haidar |
| Monitor info@radiantlyalive.com | Haidar |
| Klaviyo account time zone shows GMT+7, Bali is GMT+8 | Rafa |
| Signature scheme (G1) | Momence support |

## 10. How to check and operate it

- Health: open `/health`, expect `{"ok":true,"dryRun":false}`.
- After a class: look in the Cloudflare logs for `followup_run` (sent above 0) and `feedback_submitted`.
- Try the form: open `/feedback/test-link?key=<FEEDBACK_ADMIN_SECRET>` (only while that secret exists).
- Update the sheet: ask Claude "update the sheet".
- Deploying needs an explicit yes each time. Secrets set in the Cloudflare dashboard survive a deploy. Add them to `ra-class-attendance`, not to another Worker.
