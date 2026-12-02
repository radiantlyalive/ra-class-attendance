# Paid or free on session events (PROPOSAL for Rafa, not approved)

Asked by Haidar (2026-12-02). Names and definitions are Rafa's call. Nothing here is built except the discovery logging (`payment_shape` and `booking_seen`, deployed 2026-12-02).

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
