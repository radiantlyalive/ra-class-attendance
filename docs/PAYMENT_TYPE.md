# Paid or free on session events (names and rules APPROVED, built, payment properties off until the logs confirm)

Asked by Haidar (2026-12-02). Names and rules approved (relayed by Haidar, 2026-12-02), with these changes: donation-based sessions are marked `donation`, membership bookings count as paid, `class_type` has the values below, and the class's list price is included where Momence gives it. Discovery logging (`payment_shape`, `booking_seen`) deployed 2026-12-02 07:04 UTC. The rest is built and tested (76 tests) behind the switch `PAYMENT_PROPS` (off), see "What is live".

## Properties to add

On `Session Booked`, `Session Checked In` and `Class Follow-up Due`:

| Property | Values | Meaning |
|---|---|---|
| `payment_type` | `paid`, `free`, `unknown` | See the rules below. |
| `payment_method` | `card`, `membership`, `classpass`, `gift_card`, `cash_or_other`, `free`, `unknown` | How it was paid. One value per booking. |
| `amount_paid` | number | Money actually paid for this booking, in the currency below. `0` for membership credit, ClassPass and free. |
| `payment_currency` | text, for example `IDR` | Currency of `amount_paid`. |

`amount_paid` is deliberately not Klaviyo's built-in `value`. Klaviyo adds up `value` for revenue, so putting it on bookings as well as `Payment Succeeded` would double-count money.

## Rules (from Haidar's answers)

1. **paid**: money was paid, or a membership or package credit was used, or a ClassPass credit was used.
2. **free**: nothing was paid and no credit was used. "Community |" events are free events.
3. **unknown**: no matching payment was found. We never guess `free` from a missing payment.

So a membership booking is `paid` with method `membership`, and a ClassPass booking is `paid` with method `classpass` (the credit), both with `amount_paid` 0.

## Method mapping (to confirm from the logs)

Momence's payment methods are grouped as: card or online (stripe and its variants, paypal, xendit, and so on) become `card`. `membership` stays `membership`. `classpass` stays `classpass`. `gift-card` becomes `gift_card`. `cash`, `custom`, `imported` and similar become `cash_or_other`. `free` stays `free`. The discovery logs will show which values actually occur.

## Optional extra: `class_type`

A friendlier label next to Momence's raw `session_type`: `fitness` becomes "class", `special-event-new` becomes "community_event", `private` becomes "private", `retreat` and `course` keep their names, anything else is "other". Only `fitness` and `special-event-new` are confirmed from real data.

## Questions for Rafa

1. Approve the four property names and the three `payment_type` rules?
2. "Donation-Based" community events: should they count as `free`, even when someone donates?
3. Should the class's list price be recorded as well (for example for a membership booking), as a separate `class_price`? This needs a price source we have not confirmed, so it is optional and later.
4. Include `class_type`, and are the labels right?

## How it will work

Payment arrives first (about 11 seconds before the booking in real data). The Worker remembers each payment by member and session for a few days. When the booking or check-in arrives, it looks the payment up and adds the properties. Past events are not changed. Needs a deploy yes when built.

## What was built

- **`payment_type`:** `paid`, `free`, `donation` or `unknown`. Order of the rules: a session name containing "Donation" is `donation`; "Community |" sessions are `free`; otherwise the remembered payment decides (money, membership credit or ClassPass credit is `paid`; method `free` is `free`); with no payment found it is `unknown`.
- **`payment_method`:** `card`, `membership`, `classpass`, `gift_card`, `cash_or_other`, `free` or `unknown`. If one booking used several methods the first in this order wins: card, membership, classpass, gift_card, cash_or_other, free.
- **`amount_paid` and `payment_currency`:** the money paid for the transaction, set only when the transaction holds a single item (otherwise left out, never guessed). `0` for membership, ClassPass and free.
- **`class_price`:** the unit price Momence records for the session item, excluding tax. Left out when it is zero or unknown, so a membership or ClassPass booking may have none. To be validated against the logs.
- **`class_type`:** `class`, `community_event`, `workshop`, `sound_healing`, `kirtan` or `event`, from the session name. Keywords win over the prefix (so "Community | Vocal Sound Healing" is `sound_healing`). With no recognised prefix, Momence's `fitness` type is a class and anything else is an `event`. Private sessions currently fall into `event`.
- **Where:** `payment_type`, `payment_method`, `amount_paid`, `payment_currency` and `class_price` go on `Session Booked`, `Session Checked In` and `Class Follow-up Due`. `class_type` goes on the same events and is always on.

## What is live and what is not

- `class_type` is added as soon as this is deployed.
- Payments are remembered (KV key `pay:<memberId>:<sessionId>`, 90 days) and the extra price fields are logged from the first deploy.
- The payment properties are added to events only when `PAYMENT_PROPS` is `"true"` in `wrangler.jsonc`. It is `"true"` since 2026-12-23 (it was kept `"false"` until the logs confirmed the pairing, then switched on with a deploy).

## Real names checked against the rules (2026-12-02)

Class | (Gentle Flow, Beginner Yoga, Black Lotus Vinyasa, Hatha, RA Vinyasa, Yin) and "Open shala for self practice" are `class`. "Community | Monk Meditation and Mantra Chanting" is `community_event`. "Event | Full Moon Ceremony" (a new "Event |" prefix) is `event`.

## Open points

1. The Momence name "Community | Monk Meditation and Mantra Chanting" has no "Donation" in it, so it is marked `free`, although the schedule calls it Donation-Based. Either rename it in Momence or give a list of names to treat as donation.
2. Third-party passes (Urban Sports Club, Gympass, MyClubs) currently map to `cash_or_other`.
3. Private sessions fall into `event`. A `private` value could be added.


## Update 2026-12-18: matching payments to bookings

Finding from 9 days of `payment_shape` and `booking_seen` logs (548 payments, 772 bookings): all 485 session payments have exactly one item and carry no session id, so the first plan (match by member and session) matched 0 of 772 bookings. Matching by member and time works much better: 466 bookings (60%) have exactly one payment for the same member in the 2 minutes before the booking (median gap under half a second), 26 are ambiguous (the same member booking several sessions at once), and 283 (37%, mostly fitness classes) have no payment message at all.

Method mix of the 466 clean matches: membership (all paid 0) 236, custom payment method (paid) 125, stripe 49, cash 34, free 22.

First build (deployed 2026-12-18, version `452b882d`): bind the newest recent payment when the booking arrives. The first hour of live logs showed a flaw: Momence sends the booking and its payment in the same second, the Worker handles them in parallel, and sometimes the booking is processed before its payment is saved. Result: 2 of 9 bookings bound, and one booking took the previous booking's payment (72 seconds older).

Rebuilt (src/handlers/paymentprops.ts, 104 tests pass): match later, when both sides are saved.
- Each session booking is remembered as `book:<member>:<session>` and each session payment without a session id as `paytx:<member>:<transaction>`, one key each with the arrival time as metadata, so parallel webhooks never overwrite each other. Both live 90 days.
- When a session event is built (booked, checked in, follow-up), the Worker looks for the member's payment for that booking. It pairs the member's bookings and payments greedily, closest in time first (within 2 minutes), each used once. A booking never takes another booking's payment. A found pair is remembered as `pay:<member>:<session>` and logged as `payment_bound`.
- No close payment means `unknown`, never `free`. A `Session Booked` event can still say `unknown` when its payment is saved a moment later; the check-in and follow-up events carry the resolved value, so segments should use those.
- The pairing runs and logs even while `PAYMENT_PROPS` is "false". Bookings made before the first deploy have no `book:` key and stay `unknown`. Open: the 37% of bookings with no payment message, and whether `custom` is paid by cash or transfer (it counts as paid, method `cash_or_other`).
