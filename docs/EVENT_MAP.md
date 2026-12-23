# Event map: Momence to Klaviyo (approved by Rafa, D1)

Names below are approved by Rafa (decision D1, relayed by Haidar 2026-12-02), including `Class Follow-up Due`. They live in `src/events.ts`. Renaming a metric after it exists splits its history in Klaviyo, so avoid it.

## Activity events

| Momence webhook | Klaviyo metric | Profile | Time used | Unique id |
|---|---|---|---|---|
| `session-booked` | Session Booked | targetMemberId | webhook timestamp | `session-booked:<bookingId>` |
| `session-booking-cancelled` | Session Booking Cancelled | targetMemberId | cancelledAt | `session-booking-cancelled:<bookingId>` |
| `session-booking-checked-in` | Session Checked In | memberId | checkedInAt | `session-booking-checked-in:<bookingId>` |
| `session-booking-no-show` | Session No Show | memberId | webhook timestamp | `session-booking-no-show:<bookingId>` |
| `bought-membership-activated` | Membership Activated | memberId | webhook timestamp | event, membership, series index, request id |
| `bought-membership-cancelled-after-failed-renewal` | Membership Cancelled After Failed Renewal | memberId | webhook timestamp | same pattern |
| `bought-membership-frozen` | Membership Frozen | memberId | webhook timestamp | same pattern |
| `bought-membership-renewal-cancelled` | Membership Renewal Cancelled | memberId | webhook timestamp | same pattern |
| `bought-membership-renewal-failed` | Membership Renewal Failed | memberId | webhook timestamp | same pattern |
| `bought-membership-renewal-uncancelled` | Membership Renewal Uncancelled | memberId | webhook timestamp | same pattern |
| `bought-membership-unfrozen` | Membership Unfrozen | memberId | webhook timestamp | same pattern |
| `payment-transaction-succeeded` | Payment Succeeded | payingMember (from the transaction lookup) | transaction createdAt | `payment-transaction-succeeded:<transactionId>` |
| `payment-transaction-pending` | Payment Pending | payingMember | transaction createdAt | `payment-transaction-pending:<transactionId>` |
| `payment-transaction-failed` | Payment Failed | payingMember | transaction createdAt | `payment-transaction-failed:<transactionId>` |

## Post-class follow-up event (sent by the cron job, not by a webhook)

| Source | Klaviyo metric | Profile | Time used | Unique id |
|---|---|---|---|---|
| Cron, every 30 minutes: sessions that ended 60 minutes to 3 hours ago, each checked-in and not cancelled booking | Class Follow-up Due | the booking's member | session end plus 60 minutes | `class-followup-due:<bookingId>` |

Why a cron job: Klaviyo flows cannot wait until a date held in an event property, so the Worker sends this event at the right moment and the post-class email flow triggers on it. The email arrives 60 to 90 minutes after the session ends (the event time is the end plus 60 minutes, and the Worker sends it at the next 30-minute run). All session types are included. Properties: `alert_kind` (`low` or `comment`), `source`, `momence_member_id`, `session_id`, `session_booking_id`, `session_name`, `session_type`, `class_type`, `session_start`, `session_start_local`, `session_end`, `session_end_local`, `teacher_name`, `location_name`, `feedback_url`.

## Session event properties

`source` (always "momence"), `momence_member_id`, `session_id`, `session_booking_id`, `session_name`, `session_type`, `class_type` (class, community_event, workshop, sound_healing, kirtan or event), `session_start` (UTC), `session_start_local` (Bali time), `session_end`, `teacher_name`, `location_name`, `booked_by_someone_else`, `is_late_cancellation`, `cancelled_at`, `checked_in_at`. When a session cannot be read from Momence (403 or 404) the event still goes out with ids only and `session_lookup` = "unavailable". Behind the switch `PAYMENT_PROPS` (OFF): `payment_type`, `payment_method`, `amount_paid`, `payment_currency`, `class_price` (see `PAYMENT_TYPE.md`).

## Membership event properties

`source`, `momence_member_id`, `bought_membership_id`, `membership_id`, `membership_type`, `subscription_series_id`, `series_index`, `start_date`, `end_date`, `freeze_at`, `unfreeze_at`. Membership name is not in the webhook; adding it needs the memberships list endpoint (plan phase 1).

## Payment event properties

The webhook carries only `{id}`, so the Worker reads `GET /host/payment-transactions/{id}`. Event `value` is the amount paid and `value_currency` the currency. Properties: `source`, `momence_member_id`, `payment_transaction_id`, `payment_status`, `currency`, `paid_in_currency`, `price_excluding_vat`, `vat_amount`, `purchase_type`, `payment_source`, `item_names`, `item_types`, `refunded`. The three payment metric names are proposals under D1, like the rest.

## Profile updates (no event)

| Momence webhook | Klaviyo action |
|---|---|
| `member-assigned`, `member-updated` | Create or update profile (email, first name, last name) |
| `member-address-created`, `member-address-updated` | Update profile location |

## Lists

On `session-booking-checked-in` where `session_type` is in `CLASS_SESSION_TYPES` (the type comes from the session webhook payload when present, else from the sessions list, because the session detail has no type): add the profile to the list for that class name (KV key `classlist:<slug of session name>`). The same class name always maps to the same list, whatever the teacher or time. Adding to a list does not subscribe anyone to marketing (decision D4).

## Not handled yet

- `member-address-deleted`, `host-report-run-completed`: intentionally ignored.
- `session-created`, `session-updated`: used only to refresh the session cache.

## Example segments (built after go-live)

- Checked in to RA Vinyasa at least once in the last 90 days: `Session Checked In` where `session_name` equals "RA Vinyasa".
- First-time visitors this month: `Session Checked In` where `session_type` equals "fitness" and the profile has exactly one such event.
- Booked but did not attend: `Session No Show` at least once in the last 30 days.

## Feedback link on `Class Follow-up Due`

When `FEEDBACK_SIGNING_SECRET` is set, the event also carries `feedback_url`: a private link per booking (`<FEEDBACK_BASE_URL>/feedback?t=<token>`). The token holds booking, session and member ids and an expiry (14 days after the class ends), signed with HMAC-SHA256. It holds no name or email. Without the secret the property is omitted and the form returns 404.

## Low Feedback Alert (PROPOSED, built 2026-12-23, off)

Sent when a guest rates anything 1 or 2 out of 5, or a 3 with a written comment, in the feedback form, only when `LOW_FEEDBACK_ALERT="true"`. Rafa approves the name before it is switched on. Properties: `source`, `momence_member_id`, `session_id`, `session_booking_id`, `session_name`, `teacher_name`, `session_start_local`, `lowest_rating`, `low_ratings` (list such as `teacher:1`), `concerns` (list), `mentions_teacher`, `has_comment`. No comment text. `unique_id` is `low_feedback:<bookingId>`. No flow uses it yet. See `docs/LOW_FEEDBACK_ALERT.md`.

