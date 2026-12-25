# Plan: ra-class-attendance (Momence API v2 to Klaviyo Worker, Radiantly Alive)

Repo: `radiantlyalive/ra-class-attendance`. Worker name: `ra-class-attendance`.

## Status (2026-12-18)

The journey, production flow and everything inside the Worker are written up in `docs/JOURNEY.md`. Short version:

- **Live:** `DRY_RUN="false"` since 2026-12-02 04:33 UTC. Worker `https://ra-class-attendance.muddy-recipe-77c7.workers.dev`, version `92cac7bb` (deployed 2026-12-18; previous `7fbe1a35`, `f3967c48`, `452b882d`, `413c6179`). Webhook path `/webhooks/momence`. 104 tests pass.
- **Running in production:** booking, check-in, cancellation, no-show, membership and payment events to Klaviyo; `class_type` on session events; the cron job that sends `Class Follow-up Due` with a private `feedback_url` 60 to 90 minutes after class; the feedback form at `/feedback` (class, teacher and time shown, seven ratings, two open questions, one answer per booking, stored in KV).
- **Klaviyo:** flow `SSy4dx` "RA Post-Class Thank You" is LIVE since 2026-12-09 07:32 UTC. **Transactional: the status read "Rejected" on 2026-12-18 (reported by Haidar), but on 2026-12-23 the Klaviyo editor shows "Accepted" and the API reads `transactional: true` on the email (flow action `127346947`; it read `false` at 05:23 UTC the same day, so it was switched later that day by a person, not by Claude). Haidar okayed it for the feedback email on 2026-12-23. Effect: the email bypasses marketing consent, so guests who are not subscribed can now receive it (the 128 emails Klaviyo had skipped). Rafa owns the consent question (D4) and has not been told yet.** The Radiant Day block is promotional and must not be switched on inside a transactional email until Haidar and Rafa decide (see `docs/RADIANT_DAY.md`).
- **First results:** 454 emails in 7 days to 15 Dec (397 delivered, 57 bounced = 12.6%, 30 opened, 7 clicked, 0 unsubscribed). 9 feedback answers stored by 18 Dec, all 9 copied into the sheet (last sync 2026-12-18).
- **Google Sheet "RA Feedback":** filled MANUALLY by Claude on request. The Worker's sheet writer exists but is OFF: Google blocks service account keys in this organisation, so `GOOGLE_SERVICE_ACCOUNT_JSON` and `GOOGLE_SHEET_ID` are not set.
- **Payment labels ON since 2026-12-23** (`PAYMENT_PROPS="true"`, version `287d1c65`). **OFF or not built:** class lists (deferred), `reconcile.ts` (not implemented), signature enforcement (G1).
- **Cloudflare:** KV namespace `STATE` and eight secrets by name: `MOMENCE_CLIENT_ID`, `MOMENCE_CLIENT_SECRET`, `MOMENCE_USERNAME`, `MOMENCE_PASSWORD` (shared marketing account, D3), `MOMENCE_WEBHOOK_SECRET`, `KLAVIYO_PRIVATE_KEY`, `FEEDBACK_SIGNING_SECRET`, `FEEDBACK_ADMIN_SECRET` (test only, to be deleted).
- **Momence:** OAuth client "Class Attendance" (password grant). Outgoing webhook to the Worker URL, every event sent. The Anniversary booking clients and webhook belong to `ra-anniversary-booking` and are untouched.
- **Still open:** G1 (signature scheme), D4 opt-in method and the owner of Klaviyo form `TnVzv8`, bounce rate on the flow email, Rafa's sign-off on the feedback question wording and the new preview text, the sheet automation choice, the Klaviyo account time zone (GMT+7, Bali is GMT+8), UTM capture (Momence carries none).

**Update 2026-12-23 (evening):** the post-class flow email now uses the one-tap rating template (Klaviyo copy `Y3TKpy` of draft `UPbLir`), flow still live, re-entry set to 8 hours by Haidar. Radiant Day block still OFF (`RADIANT_DAY_PROPS="log"`). The after-purchase flow `Ty4JBa` is still a draft; its email now uses the upgraded template `V6rwV6` (copy of `SmZ5G7`) with lunch chosen at reception. The flowchart and the go-live plan for Radiant Day are in `docs/RADIANT_DAY.md`.

Read `CLAUDE.md` first for working rules. File layout is in `README.md`.

## Goal

1. Every customer activity Momence can report becomes a Klaviyo event on the right profile.
2. Anyone checked in to a class (session type "class") is added to a Klaviyo list for that class name. Same class name, same list.
3. Klaviyo segments and flows can then be built from real data with no CSV exports and no Zapier.

## Architecture

```
Momence (outgoing webhook, POST)
   -> Worker  /webhooks/momence
        verify x-webhook-secret (+ signature)  -> de-dupe on request id (KV)
        enrich from Momence API v2 (session, member)
        -> Klaviyo: POST /api/events          (every activity)
        -> Klaviyo: profile-import + add to class list   (check-ins of class sessions only)
Cron (every 30 min) -> reconcile recent sessions   (safety net, phase 3, not built)
KV "STATE": OAuth token, session cache, class-name to list-id map, seen request ids
```

Why webhooks plus a safety net: webhooks are fast but Momence documents no retry policy, so one lost delivery is one lost check-in. The cron pass makes the system self-healing. Klaviyo `unique_id` (`<event>:<bookingId>`) makes replays harmless.

The webhook payloads carry ids only (for example `sessionId`, `sessionBookingId`, `memberId`), so the Worker calls the API for session name and member email.

## Verified API facts (official docs, read 2026-12-02)

Sources:
- https://api.docs.momence.com/reference/outoging-webhooks
- https://api.docs.momence.com/docs/getting-started
- https://api.docs.momence.com/docs/authorization
- https://api.docs.momence.com/reference/webhooks-reference
- https://api.docs.momence.com/reference/apiv2hostsessionscontroller_getsessions
- OpenAPI schema: https://static.momence.com/schema/api-v2-schema.yaml

Facts:
- Base URL: `https://api.momence.com/api/v2` (taken from the endpoint listing; confirm).
- Token: `POST /auth/token`. Grants: `password` (staff accounts, for automation), `authorization_code`, `refresh_token`. OAuth client credentials go as HTTP Basic auth or in the body. Access token lasts "a few hours". The API acts with the permissions of the staff user.
- Webhooks: created in the Momence dashboard (Webhooks Configuration). Experimental, not on by default: ask Momence support to enable if missing. The secret is shown once.
- Webhook request: `POST` with body `{"payload": "<JSON string>"}`; inner JSON is `{timestamp, event, payload}`. Headers: `x-webhook-secret`, `x-webhook-signature` (HMAC-SHA256), and a request id header spelled `x-webhook-reqeuest-id` (sic) that repeats on retries.
- 22 events: `session-booked`, `session-booking-cancelled`, `session-booking-checked-in`, `session-booking-no-show` (about 2 hours after the class ends), `member-assigned`, `member-updated`, `member-address-created/updated/deleted`, `session-created`, `session-updated`, seven `bought-membership-*` events, three `payment-transaction-*` events, `host-report-run-completed`.
- Session `type` enum: `private, special-event, special-event-new, retreat, fitness, course, course-class, semester, recital`.
- Endpoints used: `GET /host/sessions`, `GET /host/sessions/{id}`, `GET /host/sessions/{id}/bookings`, `GET /host/members/{id}`, `POST /host/members/list`, `POST /host/session-bookings/{id}/check-in`.
- Lists are paged with 0-based `page` and `pageSize` (sessions up to 200, bookings up to 100).
- A third-party article (usecarly.com) claims Momence has no webhooks. The official docs contradict it. Trust the official docs.

## Schema findings (OpenAPI schema, read 2026-12-02)

Source: https://static.momence.com/schema/api-v2-schema.yaml (OpenAPI 3.0.0, 222 schemas). Server `https://api.momence.com`, paths start `/api/v2`, so `MOMENCE_BASE_URL` is right. The schema documents no webhook payloads, so G1 and G2 still need a real delivery.

| Endpoint | Response shape |
|---|---|
| `GET /host/sessions` (list) | `{pagination, payload[]}`. Each `HostSessionDto` has `id, name, type, semesterId, description, startsAt, endsAt, durationInMinutes, capacity, bookingCount, teacher, isRecurring, isCancelled, isInPerson, isDraft, inPersonLocation, tags`. Filters: `types[]`, `startAfter/Before`, `endAfter/Before`, `teacherId`, `locationId`, `includeCancelled`. |
| `GET /host/sessions/{id}` (detail) | Bare `HostSessionDetailDto`, no `payload` wrapper. Has `id, name, startsAt, endsAt, capacity, bookingCount, teacher, isRecurring, isCancelled, isInPerson, isDraft, inPersonLocation, tags` and zoom/stream fields. **No `type` field.** |
| `GET /host/sessions/{id}/bookings` | `{pagination, payload[]}`. Each `HostSessionBookingDto`: `id, member{id, firstName, lastName, email, phoneNumber, pictureUrl}, roomSpotId, checkedIn (boolean), ticketsBought, createdAt, isRecurring, recurringBookingId, cancelledAt (nullable)`. Param `includeCancelled`, `pageSize` max 100. |
| `GET /host/members/{id}` | Bare `HostMemberDto`: `id, firstName, lastName, email, phoneNumber, pictureUrl, firstSeen, lastSeen, visits, customerFields, customerTags`. `email` is required. |
| `GET /host/members` and `POST /host/members/list` | `{pagination, payload[]}` of `HostMemberDto`. Free-text `query` param. The schema does not say whether `query` matches email. |
| `GET /host/payment-transactions/{id}` | Bare `ApiV2HostPaymentTransactionDto`: `id, payingMember, paymentStatus, currency, paidInCurrency, purchaseType, paymentSource, sales[], transactionItems[], refunds[], failure, createdAt`. |

## Open gaps (not stated in the docs; verify before relying on them)

| # | Gap | How to close it |
|---|-----|-----------------|
| G1 | Signature details: HMAC key, encoding, exact signed bytes. | **Open, narrowed 2026-12-02.** Momence docs say `x-webhook-signature` is the HMAC-SHA256 checksum of the payload string. Real deliveries: signature is 64 hex characters, no prefix; headers are `content-type`, `x-webhook-request-id` (the real spelling, the docs say `reqeuest`), `x-webhook-secret`, `x-webhook-signature`; no timestamp header. The diagnostic tried HMAC with the webhook secret over the inner payload string, the raw body and timestamp variants, in hex, base64 and base64url, and nothing matched. So the HMAC key or the signed text differs from the docs. The shared secret header already authenticates requests. Options: ask Momence support for the exact scheme, or run one more diagnostic round, or accept header-secret auth and keep `SIGNATURE_MODE=log`. |
| G2 | Event name format: docs show both `session.booked` and `session-booked`. | **Partly closed.** Logs show `session-booked`, `session-booking-cancelled`, `session-booking-checked-in`, `member-assigned`, `payment-transaction-succeeded`. These are logged after normalisation, so the raw format is not confirmed. The code accepts both, so it works either way. |
| G3 | Response shapes for session detail, member, bookings. `src/momence/shape.ts` guesses defensively. | **Closed by schema.** `shape.ts` has exact types and `test/shape.test.ts` uses the schema examples. Confirm on one real response. Session `type` handled per C1. |
| G4 | How a booking shows "checked in". Needed by the cron reconcile. | **Closed by schema:** `checkedIn: boolean`, with `cancelledAt` nullable. Confirm on a real response during phase 1. |
| G5 | Is session type `fitness` what Momence calls a "Class"? | **Supported, not closed.** "Class \| Hatha" and "Class \| Black Lotus Vinyasa" are both `fitness`. "Community \| Monk Meditation and Mantra Chanting" is `special-event-new`, so it never reaches a class list. Close with the full sessions list (needs Momence API access from a place that holds the credentials). |
| G6 | Does `session.name` include the "Class \|" prefix? | **Closed, with an exception: usually yes.** Most names carry a prefix ("Class \| Hatha", "Community \| ..."). "Open shala for self practice" has none (type `fitness`) and differs from the schedule graphic ("Free Open Shala"). Segments must use the exact Momence `session_name`. |
| G7 | No member lookup by email found, and no payment-transaction lookup. | **Payment lookup closed by schema** (see C2) and payment events are built. Member lookup by email is still unconfirmed, and is not needed by the Worker today. |
| G8 | Webhook retry policy, timeout, expected response code. | **Partly observed.** While the secret was missing, rejected deliveries came back about once a minute for several minutes and were accepted once the secret was set, so Momence appears to retry non-2xx responses roughly every minute. Limit and total window unknown. Rate limits still unknown. |
| G9 | Klaviyo API revision. `2025-10-15` is set; a newer one may exist. | Check Klaviyo API docs and update `KLAVIYO_REVISION`. |

## Conflicts found in the schema (decided by Haidar, 2026-12-02)

- **C1 Session `type` is not on the detail endpoint. Decided: use both sources.** The schema says `GET /host/sessions/{id}` has no `type`; only the list endpoint does. `MomenceClient.getSession` now takes `type` from a `session-created` or `session-updated` webhook payload when it carries one, else finds the session in `GET /host/sessions` (one-minute window around the start time). A session whose type cannot be found is returned as `unknown`, logged as `session_type_unresolved` and not cached, so it never reaches a class list. Still to confirm on real data: whether the session webhooks carry `type` (G2), and G5 and G6.
- **C2 Payment lookup exists. Decided: build payment events now.** `GET /host/payment-transactions/{id}` exists, contrary to the earlier G7 note. The three `payment-transaction-*` webhooks now produce `Payment Succeeded`, `Payment Pending` and `Payment Failed` events. These names are proposals and still need Rafa's approval under D1. Member lookup by email is still unconfirmed (the `query` param semantics are not in the schema).

## Decisions for Rafa (do not make these on his behalf)

- **D1 Event names. APPROVED by Rafa (relayed by Haidar, 2026-12-02): the names in `docs/EVENT_MAP.md` as proposed, including the three payment names.** Any later rename is a one-line change in `src/events.ts` but changes the Klaviyo metric, so flows must be built on the final names. Original note: proposed names are in `docs/EVENT_MAP.md`. Rafa approves before go-live. Names are generic (`Session Checked In`) with a `session_type` property, so classes, courses and retreats are one family and segments filter on type.
- **D2 Lists: auto-create or approved allowlist.** Also: class names include the Momence prefix ("Class | Hatha"). **Approved by Rafa (relayed by Haidar, 2026-12-02): list names keep the Momence prefix, for example "Class | Hatha".** No code change needed. **Approved by Rafa (relayed by Haidar, 2026-12-02): only map an approved list of class names. `AUTO_CREATE_LISTS` stays `false`.** To do: an approved list of class names and the Klaviyo list id for each, seeded into KV as `classlist:<slug>` (needs an explicit yes per Klaviyo or KV write; the Worker never creates lists). `AUTO_CREATE_LISTS=false` means a new class name is logged and skipped until someone maps it. `true` creates a list the first time a class name appears, which can spawn lists from one-off or misspelled names.
- **D3 Momence staff user for the integration. DECIDED by Rafa (relayed by Haidar, 2026-12-02): use the shared marketing account.** This differs from the recommendation below (a dedicated minimum-permission user), so the API inherits whatever permissions that account has. Confirmed by Haidar (2026-12-02): the Cloudflare secrets `MOMENCE_USERNAME` and `MOMENCE_PASSWORD` are the marketing account. Its Momence role should be no broader than needed. Original note: The API inherits that user's permissions. Recommend a dedicated staff user with the minimum permissions, not a personal admin login.
- **D4 finding (2026-12-02, later):** on Haidar's test profile the consent came from a **Klaviyo Form** (`$consent_method` "Klaviyo Form", form id `TnVzv8`), timestamped about 8 seconds after the Worker's `Session Booked` event. The same profile has a property `Event Name` = the class name, which this Worker never writes. So a Klaviyo form on or after the booking flow (not the Worker) subscribes people and sets that property. Ask Abe or Rafa who owns form `TnVzv8` and where it is shown. This Worker writes only email, first name, last name and address to profiles; session details live on events.
- **D4 observation (2026-12-02):** another system, not this Worker, already subscribes people who book. Two profiles got "Subscribed to Email Marketing" and "Subscribed to List" events for the list "Physical Payment | Client" about 8 seconds after their `Session Booked`. This Worker has no subscribe code path and no list mappings exist. The source is probably the existing booking engine or another automation and has not been identified. Rafa should know before deciding how attendees opt in.
- **D4 Marketing consent. APPROVED by Rafa (relayed by Haidar, 2026-12-02: "that's okay"): the Worker never subscribes anyone.** Not yet stated: how class attendees opt in before any marketing send to a class list. Original note: Adding a person to a list does not subscribe them to marketing, and the Worker deliberately never does. Rafa decides how class attendees opt in before any marketing send to a class list.
- **D5 What counts as attendance. DECIDED by Rafa (relayed by Haidar, 2026-12-02): ClassPass and free check-ins count.** This is what the code already does (every check-in of a class-type session), so no change is needed. Original note: **Approved by Rafa (relayed by Haidar, 2026-12-02): "Community |" sessions (type `special-event-new`) get class lists too.** `CLASS_SESSION_TYPES` is now `fitness,special-event-new` in `wrangler.jsonc`; live after the next deploy. The question of whether ClassPass and free check-ins count as attendance is still open. Do ClassPass and free check-ins count? The event carries enough to filter either way, but list membership currently follows all check-ins of class sessions.

## Phases

Rule for every phase: write one thing, read it back, then continue. No deploy and no `DRY_RUN=false` without an explicit yes from Haidar or Rafa for that specific step.

### Phase 0: repo and accounts (Haidar) - DONE
- [x] GitHub repo created and pushed.
- [x] KV namespace `STATE` created, id in `wrangler.jsonc`.
- [x] Momence OAuth client created, webhooks available.
- [x] Secrets saved in the Cloudflare dashboard (the session cannot use Haidar's terminal). Never paste secrets into chat or code.
- [x] D3: the staff user behind `MOMENCE_USERNAME` is the shared marketing account (Rafa's decision, confirmed by Haidar). Its Momence role should be no broader than needed.

### Phase 1: close the gaps in dry run
1. [x] Deployed once with `DRY_RUN=true` (explicit yes given). Momence outgoing webhook points at the Worker URL.
2. [~] Real deliveries are arriving and were read from the Worker logs (Cloudflare observability API). G1 is narrowed but open, G2 partly closed. A live check-in and payment have not been seen yet.
3. [x] OpenAPI schema read. G3 and G4 closed, G7 closed for payments, `shape.ts` has exact types, C1 and C2 built with tests. Confirm on a live check-in and payment.
4. [~] G6 closed, G5 supported by real sessions. `CLASS_SESSION_TYPES` is `fitness,special-event-new` (D5, approved).
5. [ ] Check a live check-in end to end: event body in Klaviyo, no errors. (List resolution is skipped: lists are deferred.)
6. [x] Session type resolves on real sessions with no `session_type_unresolved` warnings (C1). Not yet known whether the session webhooks carry `type`, which only affects speed.
7. [ ] `SIGNATURE_MODE`: stays `log` until G1 is closed (needs an explicit yes to enforce). The secret header already authenticates requests.

### Phase 2: Klaviyo go-live - DONE for events
1. [x] D1 approved (event names, including `Class Follow-up Due`), D2 prefix approved and lists deferred, D4 "never subscribes" approved, D5 decided. D4's opt-in method is still open.
2. [x] Class-list mappings: deferred. Events plus segments are enough for now.
3. [x] `DRY_RUN=false` since 2026-12-02 04:33 UTC, with an explicit yes. `Session Booked` confirmed in Klaviyo.
4. Save and publish are separate confirmations (applies to the post-class flow).

### Phase 3: safety net and backfill
1. Implement `src/handlers/reconcile.ts` (design is in the file header).
2. Backfill history: iterate past sessions and bookings through the same `processWebhook` path using synthetic webhooks, in date order, rate-limited. Start with Monday 30 Nov 2026 (RA Vinyasa, 15 signups, 15 checked in) as the first test.
3. Optional: Cloudflare Queues for retries if the paid plan is available. Not needed for v1.

### Phase 4: Klaviyo build (separate task, uses the Klaviyo connector)
- Segments, for example "Checked in to RA Vinyasa, last 90 days" (not built yet).
- Post-class flow: draft `SSy4dx` created, see "Post-class email". Going live needs an explicit yes.
- Flows triggered on the real metric, per `ra-klaviyo-event-flow-launch` rules. Remember flows only fire on new events.

## Next steps (2026-12-18)

Haidar:
1. Delete the Cloudflare secret `FEEDBACK_ADMIN_SECRET` on `ra-class-attendance` when testing is finished (it was also added by mistake to the Worker `ra-site-data`; check it is gone there too).
2. Ask Rafa to confirm the feedback question wording and the new preview text "Two minutes, tell us how it was."
3. Decide how the sheet gets filled: keep asking Claude to "update the sheet" (manual), or approve an Apps Script web app or a Zapier Zap (needs a Worker change and a deploy yes).
4. Bounce rate 12.6% on the flow email: ask Claude to look at which addresses bounce.
5. Make sure info@radiantlyalive.com is monitored (the reply-to address).
6. Ask Abe or Rafa who owns Klaviyo form `TnVzv8`; decide how attendees opt in (D4).
7. G1: ask Momence support for the exact `x-webhook-signature` scheme, or keep the secret header as the permanent authentication.
8. Ask Rafa to check the Klaviyo account time zone.
9. UTM and campaign source: Momence carries none. The Klaviyo form `TnVzv8` is on a Squarespace page and the Klaviyo script is active. Run the UTM test (open the site with `?utm_source=test&utm_medium=test&utm_campaign=test`, submit the Klaviyo form with a test email, then have Claude read the profile) and decide with Rafa whether a Squarespace script is needed.

Claude:
1. Sync new feedback answers into the sheet when asked (the sheet was up to date with all 9 stored answers on 2026-12-18).
2. Look at the bounced addresses on request (patterns only).
3. After about a week of `payment_shape` logs: propose flipping `PAYMENT_PROPS` (needs a deploy yes). One membership booking had no session id on its payment, so the matching rule needs a decision.
4. Phase 3 when asked: `reconcile.ts` and the backfill. Phase 4 when asked: per-class segments from `Session Checked In`.

Each needs its own explicit yes: any deploy, `SIGNATURE_MODE=enforce`, `PAYMENT_PROPS=true`, creating Klaviyo lists, seeding list mappings, any backfill, any change to the live flow or template.

## Post-class email (2026-12-02)

- **Decided (Haidar, with Rafa's approval relayed, 2026-12-02):** timing option A (the Worker sends the follow-up event), the copy, event name `Class Follow-up Due`, subject "How do you feel after class?", preview "Reply and tell us. We would like to hear it.", button to https://www.radiantlyalive.com/classes, sender marketing@radiantlyalive.com (label "Radiantly Alive Yoga"), reply-to info@radiantlyalive.com, one email per person per day, all session types.
- **Template (done):** Klaviyo library template "RA Post-Class Thank You (draft)", id `UnFUJZ`, drag-and-drop in the RA layout. Read back with the schedule link in place. Not yet opened in the Klaviyo editor or an Outlook inbox.
- **Worker job (deployed 05:04 UTC):** `src/handlers/followup.ts`, run by the 30-minute cron. Sends `Class Follow-up Due` for each checked-in, not cancelled booking of a session that ended 60 minutes to 3 hours ago, so the email follows 60 to 90 minutes after class (changed from 30 to 60 on 2026-12-02 for the feedback form). A KV mark per booking (set only after a real send) plus the Klaviyo unique id stop double sends. The first run sends for classes that ended in the last three hours, and no flow exists yet, so nobody is emailed.
- **First run (2026-12-02 05:30 UTC):** 3 sessions, 32 `Class Follow-up Due` events sent, 0 skipped, 0 failed. The metric exists in Klaviyo (id `UcvpLm`, API integration). Sampled events have `source` momence, `session_type`, `session_end_local` in Bali time, and no test, note or flow-suppression fields. Nobody was emailed, because no flow was live.
- **Flow (created as a DRAFT, 2026-12-02):** "RA Post-Class Thank You", id `SSy4dx`, status draft. Read back and confirmed: trigger metric `UcvpLm`, one email action, sender marketing@radiantlyalive.com (label "Radiantly Alive Yoga"), reply-to info@radiantlyalive.com, subject "How do you feel after class?", preview "Reply and tell us. We would like to hear it.", smart sending off, transactional false, UTM tracking (utm_source klaviyo, utm_medium email, utm_campaign class-followup-due), re-entry once per day. Klaviyo cloned the template into the flow as `SfwZAU`; that copy sends, and the library copy `UnFUJZ` is separate, so edit `SfwZAU` (or re-point the action) for later changes. The email action status is draft too.
- **Go live:** done 2026-12-09 with Haidar's explicit yes (see "Post-class flow LIVE" below).
- **Transactional:** the Klaviyo API ignores `transactional: true`. Haidar applied for transactional status in the Klaviyo editor; it was **rejected** on 2026-12-18 (reported) and is **Accepted and switched on as of 2026-12-23** (read back from the API: `transactional: true`). Before that the email was a marketing email that reached subscribed profiles only. Subscription at booking comes from the Klaviyo form `TnVzv8`, not from this Worker.

## Paid or free on session events (`payment_type`, started 2026-12-02)

- **Ask (Haidar):** a `payment_type` (paid or free) and the amount on session events.
- **Why it needs work:** Momence's booking message carries no price or payment (`session-booked` has only sessionId, sessionBookingId, payingMemberId, targetMemberId). Price and payment method are only on the separate `payment-transaction-*` message, and its sales items name the session and the member. In real data the payment arrived about 11 seconds before the booking.
- **Plan:** remember each payment by member and session for a few days, then add `payment_type`, `amount_paid` (not Klaviyo's `value`, which would double-count revenue) and optionally `payment_method` to `Session Booked` and `Session Checked In`. A booking with no payment found is `unknown`, not `free`.
- **Definitions given by Haidar (2026-12-02), pending Rafa's confirmation:** ClassPass counts as **paid**, with payment method "classpass" (the credit). A membership-credit booking counts as **paid**. "Community |" events are **free** events. The full proposal (property names, rules, method mapping, questions) is in `docs/PAYMENT_TYPE.md`, waiting for Rafa.
- **Step 1, discovery logging (built, 49 tests pass, DEPLOYED 2026-12-02 07:04 UTC, version `02c180cc`):** the Worker logs `payment_shape` (transaction id, status, purchase type, payment source, payment methods, session ids, member ids, amount, currency) for each payment, and `booking_seen` (session id, booking id, member ids, session type) for each booking. Ids and enum values only, never email or name. Comparing the two in the Worker logs shows which bookings arrive with no payment message (free, membership credit, ClassPass) and which method values really appear.
- **Step 2 (built 2026-12-02, 76 tests pass, DEPLOYED 07:14 UTC as version `2650ab8e` with `PAYMENT_PROPS="false"`):** names and rules approved. Built: `class_type` (always on), payment memory, and `payment_type` (paid, free, donation, unknown), `payment_method`, `amount_paid`, `payment_currency` and `class_price` behind the switch `PAYMENT_PROPS` (off). Details in `docs/PAYMENT_TYPE.md`. Flip the switch only after the `payment_shape` logs confirm the method mapping, with a deploy yes.

## Test matrix (extend in phase 1)

- Valid and invalid secret, valid and invalid signature, both signature encodings.
- Duplicate request id returns 200 without re-sending.
- Check-in of a class session: event sent, profile upserted, added to list.
- Check-in of a non-class session (retreat, course): event sent, no list.
- Member with no email: skipped and logged without the member's details.
- Klaviyo 429 and 5xx: retried, then 500 returned so Momence retries.
- Momence 401: token refreshed once.
- Session type: from the webhook payload, else the sessions list, else `unknown` and not cached (`test/client.test.ts`).
- Payment events: value, currency, unique id, no email skipped (`test/events.test.ts`).

## Feedback form (built 2026-12-02, DEPLOYED as version `98455f7b`, secret set)

Requested by Haidar: a feedback form with a private link per person, on the Klaviyo event, one hour after the session ends, submissions recorded in a spreadsheet. Decided by Haidar: reuse `Class Follow-up Due` (no new event name), store in the Worker first and connect the spreadsheet later, record booking id, member id and first name (no email).

- **Link:** `feedback_url` property on `Class Follow-up Due`. HMAC-signed token (ids and expiry only), valid 14 days after the class ends. Follow-up delay changed from 30 to 60 minutes, so the event, and the email, arrive 60 to 90 minutes after the end.
- **Form:** served by the Worker at `/feedback?t=<token>`, RA palette, no JavaScript. Seven 1 to 5 ratings (feeling, class, teacher, teaching, studio, reception, RA team) and two open questions (message to the teacher, anything else). Every question optional, at least one answer needed. One submission per booking. Wording lives in `src/feedback/questions.ts`.
- **Storage:** KV `feedback:<bookingId>` (record: ids, first name, class name, class type, teacher, session times, answers) and `fbmeta:<bookingId>` (30 days, written when the event is sent). Logs hold ids only.
- **Needs before it works:** secret `FEEDBACK_SIGNING_SECRET` set by Haidar in the Cloudflare dashboard (any long random string), then a deploy yes. Without it nothing changes.
- **Spreadsheet (built, off until configured):** the Worker writes each submission to a Google Sheet with the Sheets API and a service account (`src/feedback/sheets.ts`). Secrets `GOOGLE_SERVICE_ACCOUNT_JSON` and `GOOGLE_SHEET_ID`, var `GOOGLE_SHEET_TAB` (default `Feedback`). KV stays the source of truth: a failed write is queued (`fbpending:<id>`) and the 30-minute cron retries it; `fbsheet:<id>` marks a row as written, so no duplicates. Row 1 of the tab must hold the headers in `FEEDBACK_HEADERS`. The sheet must be shared with the service account email as Editor.
- **Test link (DEPLOYED, version `8dc67d22`):** `GET /feedback/test-link?key=<FEEDBACK_ADMIN_SECRET>` redirects to a working form for a fake booking labelled TEST (id 9,000,000,000 and up). Off unless the secret `FEEDBACK_ADMIN_SECRET` is set. Delete that secret after testing.
- **Not built:** the flow email using `feedback_url` (the draft flow `SSy4dx` still points its button at the classes page), and Rafa's sign-off on the question wording.

## Session lookup 403 fix (built and DEPLOYED 2026-12-02, version `98455f7b`)

`session-booking-cancelled` for session 147736871 failed with `momence_get_403` on every delivery, Momence retried about every 5 minutes (7 failures in 4 hours). Fix: a 403 or 404 on the session lookup no longer fails the webhook. The Worker logs `session_unavailable` (ids only) and sends the event with the session id and `session_lookup: "unavailable"`. Other errors (5xx, network) still return 500 so Momence retries. Tests added.

## Payment logs check (2026-12-02, 5 `payment_shape` lines since the 07:14 deploy)

- 4 POS product sales, method `custom`, item type `product` (all one member). Not session payments.
- 1 session booking paid by membership: method `membership`, paid 0. The log shows no `sessionIds` for it (the sale item seems to carry no `session`, which the schema marks optional), so the Worker cannot match that payment to the booking by session id. Needs more samples before `PAYMENT_PROPS` is flipped.
- 6 of 7 `booking_seen` bookings had no payment message at all (free, ClassPass or similar), which matches the earlier finding.

## Feedback form: class and teacher shown (built and DEPLOYED 2026-12-09, version `413c6179`)

Requested by Haidar: the form must name the teacher and the class the person joined. Built: a card at the top with the class name (Momence prefix such as `Class |` dropped for display only), the teacher and the start time in Bali time. The questions use the names: "How was RA Vinyasa?", "How was <teacher>?", "How was the way <teacher> taught ...", "What would you like to say to <teacher>?". With no teacher on the session the form says "your teacher". Stored records and sheet rows are unchanged. 94 tests pass. Rafa still to confirm the question wording.

## Post-class flow LIVE (2026-12-09, 07:32 UTC, approved by Haidar)

Flow `SSy4dx` "RA Post-Class Thank You" and its email action are `live`, read back from Klaviyo. Trigger: `Class Follow-up Due` (metric `UcvpLm`), no filter. One email per person per day (re-entry 1 day). The email is a marketing email (transactional off), so only subscribed profiles receive it. The button uses `feedback_url`, with the classes page as fallback. Flows fire only on new events, so nothing is sent for earlier events. Rafa's sign-off on the question wording was still pending when it went live (Haidar's call). Preview text changed 2026-12-09 (Haidar) from "Reply and tell us. We would like to hear it." to "Two minutes, tell us how it was." because the reply line was removed from the body. Rafa approved the old text, so he should confirm the new one.

## Transactional status (rejected 2026-12-18, accepted and on 2026-12-23)

Haidar asked whether the feedback email should be transactional, then ticked "Apply for transactional status" on the email in flow `SSy4dx` (live flow, not set to draft first, because flows never backfill). Before the tick, the Klaviyo API still read `transactional: false` and an unchanged update time. On 2026-12-18 Haidar reported that Klaviyo **rejected** it. Not read back by Claude (the Klaviyo connection was down at the time). Result: the email stays a marketing email (subscribed profiles only), and the flow kept sending. Reaching unsubscribed guests would need a policy decision by Rafa (D4).

**Update 2026-12-23:** the status now shows Accepted and the email is switched to transactional (`transactional: true` read back from the API; it was `false` at 05:23 UTC that day). Haidar said it is okay for the feedback email. Open: Rafa has not been told (D4, consent); the Radiant Day offer block is promotional and stays off while the email is transactional, until Haidar and Rafa choose between (1) a separate marketing email for the offer, (2) marketing status for the feedback email with the block inside, or (3) both as they are, which is not recommended. Docs that said "rejected" describe the 18 December state.

## Improvements done 2026-12-18 (Haidar: working improvements, no approval stops)

1. **Bad email addresses.** Cause found with Klaviyo data: 82 of 617 recipients bounced (9 to 19 Dec), 78 of them Gmail addresses that do not exist, 84% of them new profiles created the same day as the first booking. Spread across all classes, so not a class problem. Delivered: the sheet tab `Bounced emails` (82 rows, columns for reception to correct), `docs/RECEPTION_EMAIL_CHECK.md`, and a daily scheduled task `trig_014dCH7oEPD89WaPUbu1ZqeQ` (23:07 Bali) that appends new bounces and new feedback answers to the sheet. The task was created with no connectors, so Haidar must add the Klaviyo and Google Sheets connectors to it (claude.ai/code/routines) before it can write.
2. **More answers.** Live flow email changed (read back from Klaviyo): subject "Two minutes: how was your class?", preview "Seven quick ratings and an optional note. It helps us improve.", new template v2 (`SEnbAi`, flow copy `UQwAHA`) that names the class and teacher and states it takes two minutes. Rollback: subject "How do you feel after class?" and template `SfwZAU`. Baseline for comparison (9 to 19 Dec): 617 sent, 532 delivered, 85 bounced, 44 opened, 9 clicked, 9 answers. Review on 2026-12-26. See `docs/FEEDBACK_PLAYBOOK.md`. Rafa should be told the subject and preview text changed.
3. **Payment type.** Log analysis showed 0 of 772 bookings could be matched by session id. A member-plus-time rule was built, then rebuilt the same day to pair later (at check-in and follow-up) after the first hour of live logs showed a race between the booking and payment webhooks; see `docs/PAYMENT_TYPE.md`. 104 tests pass. First version deployed as `452b882d` (that first deploy was blocked by the approval check, then allowed by Haidar); the later-matching rebuild is DEPLOYED as `92cac7bb`. The 2026-12-19 check (114 bookings, 62 paired cleanly = 54%, one payment each, max gap 2.5 s, no wrong pair) led Haidar to approve switching it on: `PAYMENT_PROPS="true"` deployed 2026-12-23 as version `287d1c65`. About 46% of bookings have no payment message and stay `unknown`.
4. **Not done:** per-class segments and class lists (lists are deferred by decision D2; segments were not built), a "Feedback Submitted" event and reminder email (needs the guest's email stored with the answer, a privacy decision for Rafa).

## Apps Script feedback path (built 2026-12-18)

The Worker can now add each feedback answer to the sheet through a Google Apps Script web app, with no Google key (the Sheets API key is blocked by the organisation policy). Code `apps-script/Code.gs`, setup `docs/SHEET_APPS_SCRIPT.md`, 103 tests pass, DEPLOYED as version `f3967c48`. Secrets `SHEET_WEBHOOK_URL` and `SHEET_WEBHOOK_KEY` switch it on; without them nothing changes. The script ignores a booking id already in the sheet, so retries never duplicate, and it stores text starting with `=`, `+`, `-` or `@` as plain text. LIVE since 2026-12-18 (Worker version `7fbe1a35` logs the script's refusal reason). Haidar pasted the script, set `SHEET_KEY`, published the web app with access Anyone (a domain-only deployment redirects to a Google sign-in and the Worker cannot use it), and added the secrets `SHEET_WEBHOOK_URL` and `SHEET_WEBHOOK_KEY`. First test failed with a refusal until the two passwords matched; the second test (booking 9000305074) reached the sheet within seconds. Haidar deletes the TEST rows. The web app address and password are never written to the repo. Bounced emails are not covered by this path (they come from Klaviyo): a Klaviyo flow webhook or a Zapier Zap could feed the same script later, or the daily Claude task keeps doing it.

## Radiant Day block in the post-class email (2026-12-23)

- Decided by Haidar: every guest sees the block once, in their next post-class email after go-live. Marked as shown only after Klaviyo reports the email received. Second chance after 60 days is built but off (`RADIANT_DAY_REPEAT_DAYS="0"`). No end date in the copy. Rafa informed that targeting is "everyone once".
- Built and DEPLOYED 2026-12-23 as version `ce3e71bd`, with the block OFF (`RADIANT_DAY_PROPS="false"`): `src/handlers/radiantday.ts` (decision, buyer memory, delivery poll via Klaviyo Received Email events of flow `SSy4dx`). The earlier Momence history check (`firstclass.ts`) is no longer used and is set off (`FIRST_CLASS_PROPS="off"`).
- Draft Klaviyo template `WVKVj8` holds the block inside `{% if event.show_radiant_day %}`. Not in any flow. Live email template `UQwAHA` untouched.
- To go live (each needs its own yes): set `RADIANT_DAY_PROPS="true"` and deploy; point flow action `127346947` at the new template. Check first that the Klaviyo key can read events (poll logs `radiant_day_poll_failed` if not). Seed `rdbought:<memberId>` for Radiant Day buyers since 10 Dec before go-live.
- Open: Azza reviews the block copy; Rafa's copy approval; lunch, afternoon classes and class card line after today's after-purchase review.
- Review file: https://claude.ai/artifact/5exExbkcho9P7A6J523AX2

### Radiant Day buyer seed (2026-12-23)

- Klaviyo `Payment Succeeded` events since 2 Dec (1,818) were searched for item names containing "Radiant Day": **none found**. There is nothing to seed. The Worker now records `rdbought:<memberId>` for any future Radiant Day payment, so buyers are excluded from then on.
- Note for the AoV goal: no Radiant Day sale appears in the payment events since the offer opened on 10 Dec. If sales exist in Momence but not in these events, the Worker did not see them (payments without a payer email are skipped), so check Momence directly before reading too much into this.
- Klaviyo key read test: `RADIANT_DAY_PROPS="log"` build (also reads received emails, marks nothing) is committed; deploy pending a yes. Read `radiant_day_poll` or `radiant_day_poll_failed` in the logs after the next cron run.

### One-tap rating (2026-12-23)

- Decided by Haidar: keep "How do you feel after class?" as the one-tap question; change flow `SSy4dx` re-entry from 1 day (Claude proposed 12 hours; Haidar set **8 hours** in the Klaviyo editor, the API cannot change it); transactional not pursued (rejected 18 Dec, consent is D4).
- Worker DEPLOYED as `0af6c2e9`: the feedback link accepts `&r=1..5`, pre-selects "feeling", shows "Send my rating", saves only on send (mail scanners cannot record ratings). The flow email now uses it (switched 2026-12-23).
- Draft template `UPbLir` (one-tap rating row + Radiant Day block, not in any flow). Test sent to Haidar with a layout-only link. Going live needs: yes to point action `127346947` at `UPbLir`.
- Review file: https://claude.ai/artifact/VDPMP97L35QcUSwzJNvS9n

### Radiant Day block position (2026-12-23)

- Decided by Haidar: feedback first, Radiant Day second. Decide after the first week of the block being live whether to test Radiant Day above the rating row (split by a second event property). Watch: Radiant Day link clicks (`utm_content=radiant-day-banner` and `radiant-day-block`), Momence Radiant Day sales, feedback submissions, Gmail opens.
- Template `UPbLir` now has the plum banner Radiant Day block (desktop and phone banner images, large price image, solid Crimson button), logo header, Agrandir headline images with phone versions, mobile side padding 16px, amber lines removed. Tests sent to Haidar, Abraham, Viva and Azza. Block still off (`RADIANT_DAY_PROPS="log"`), flow still on template `UQwAHA`.
- Still needed before go-live: Haidar's yes to point flow action `127346947` at `UPbLir`; Azza's copy review before `RADIANT_DAY_PROPS="true"`; preview line decision.

### Switched on 2026-12-23 (evening)

- Flow action `127346947` now uses the one-tap template (Klaviyo made its own copy, `Y3TKpy`; subject, preview, sender, reply-to and UTM tags unchanged; flow still live). Rollback: point it back at `UQwAHA`. Block still off. Still open: the preview text decision.
- After-purchase flow action `129346688` now uses `V6rwV6` (copy of the upgraded draft `SmZ5G7`). Flow still a draft. Rollback: `VSSqnS`. Lunch wording changed on Haidar's request (choose at reception, no menu); reception or cafe to be confirmed.
- Flowchart, rules and go-live plan for Radiant Day: `docs/RADIANT_DAY.md`. Combined review file: https://claude.ai/artifact/VDPMP97L35QcUSwzJNvS9n

### Low-score alert (built 2026-12-23, OFF)

- Asked by Haidar: alert Viva on low feedback so she can reach out, offer an interview and a complimentary class, and talk to the staff mentioned. Decided: any single rating of 1 or 2 out of 5, and a 3 with a written comment (added the same day); email plus a Klaviyo event.
- Built, tested (139 tests pass), NOT deployed: `src/feedback/lowscore.ts`, switch `LOW_FEEDBACK_ALERT="off"`, Apps Script `alert_` function, event `Low Feedback Alert` (name proposed, Rafa to approve). Flowchart, contents and switch-on steps: `docs/LOW_FEEDBACK_ALERT.md`.
- To switch on: Haidar updates the Apps Script and sets `ALERT_EMAIL`; test with `email`; Rafa approves the event name; yes to `true`. Open: backup recipient, complimentary class policy, whether the 3-with-a-comment rule alerts too often.
- DEPLOYED 2026-12-23 as version `fe6a30cd` with `LOW_FEEDBACK_ALERT="email"` (email to Viva only, no Klaviyo event). Next: test with the test link and a rating of 1, delete the TEST sheet row, then Rafa approves the event name before `"true"`.

### After-purchase wording and Viva's block copy (2026-12-23, updated 2026-12-24)

- After-purchase flow email now uses template copy `RBSv6D` (of draft `SmZ5G7`): lunch is ordered directly at the cafe, no menu, following Viva's monday reply (Haidar had said reception; to be confirmed). Flow still a draft, not transactional (Abe's request to mark it transactional not done, D4). Test sent to Haidar.
- Viva's new Radiant Day block copy is in draft template `UZ6fkr` (v4), banner rebuilt. Not in any flow. Choice between the current copy and Viva's, Azza's review, Rafa's approval and the transactional question are open. Details and the monday source: `docs/RADIANT_DAY.md` section 6. Review files: https://claude.ai/artifact/VDPMP97L35QcUSwzJNvS9n and https://claude.ai/artifact/PeJ9UsghLqSgAkEKFNzmra

### Radiant Day block SWITCHED ON (2026-12-24)

- Haidar said "turn it on" after being told the open points. `RADIANT_DAY_PROPS="true"`, DEPLOYED as version `0ef1c16e` (previous with `LOW_FEEDBACK_ALERT="email"`: `fe6a30cd`). From the next cron run, each guest not yet shown the offer, not a buyer and not pending gets `show_radiant_day: true` on their `Class Follow-up Due` event. They see the **old block copy** (banner "Stay a whole day next time") inside the live post-class email (Klaviyo copy `Y3TKpy`). Viva's copy (draft `UZ6fkr`) is NOT live.
- Known exposure, told to Haidar before the switch: the post-class email is transactional (since 2026-12-23), the block is promotional, so guests who are not subscribed to marketing can receive an offer. Azza's review and Rafa's copy approval and consent decision (D4) were still open. Haidar chose to proceed.
- Rollback: set `RADIANT_DAY_PROPS` back to `log` and deploy. Guests already marked pending or shown stay marked (`rdpending`, `rdshown`).
- Watch: the next cron run logs `radiant_day_decision ... mode:true`; Klaviyo Received Email events mark guests as shown. First week: Radiant Day link clicks (`utm_content=radiant-day-banner`, `radiant-day-block`), Momence sales, feedback submissions, Gmail opens.

### Form-opened logging (2026-12-25)

- Worker DEPLOYED as version `f89e3b86`: a valid `GET /feedback` now logs `feedback_opened` with booking, session and member ids, the tapped rating (1 to 5, or null) and whether the booking was already answered. No token, name or email. 140 tests pass. Purpose: count guests who tap a rating or open the form and never send. Read it in the Cloudflare logs (Workers Observability) for `ra-class-attendance`; Klaviyo "Clicked Email" events (URL with `&r=N`) are the other source.
- Finding that led to it (23 to 25 Dec, new layout): 3 rating clicks from 2 guests, 1 sent. The bigger gap is that few guests click at all (3 clicks from 142 delivered).
- Bounced emails tab refreshed by Claude on 2026-12-25 (rows 85 to 172, 18 to 25 Dec). It stays manual until the daily routine has the Klaviyo and Sheets connectors.

