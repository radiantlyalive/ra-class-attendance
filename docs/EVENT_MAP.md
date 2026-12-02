# Event map: Momence to Klaviyo (PROPOSED, needs Rafa's approval)

Names below are proposals (decision D1). They live in `src/events.ts` and can be renamed in one place before go-live.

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

## Session event properties

`source` (always "momence"), `momence_member_id`, `session_id`, `session_booking_id`, `session_name`, `session_type`, `session_start` (UTC), `session_start_local` (Bali time), `session_end`, `teacher_name`, `location_name`, `booked_by_someone_else`, `is_late_cancellation`, `cancelled_at`, `checked_in_at`.

## Membership event properties

`source`, `momence_member_id`, `bought_membership_id`, `membership_id`, `membership_type`, `subscription_series_id`, `series_index`, `start_date`, `end_date`, `freeze_at`, `unfreeze_at`. Membership name is not in the webhook; adding it needs the memberships list endpoint (plan phase 1).

## Profile updates (no event)

| Momence webhook | Klaviyo action |
|---|---|
| `member-assigned`, `member-updated` | Create or update profile (email, first name, last name) |
| `member-address-created`, `member-address-updated` | Update profile location |

## Lists

On `session-booking-checked-in` where `session_type` is in `CLASS_SESSION_TYPES`: add the profile to the list for that class name (KV key `classlist:<slug of session name>`). The same class name always maps to the same list, whatever the teacher or time. Adding to a list does not subscribe anyone to marketing (decision D4).

## Not handled yet

- `payment-transaction-succeeded`, `-pending`, `-failed`: the payload is only `{id}` and no lookup endpoint was found in the docs (gap G7).
- `member-address-deleted`, `host-report-run-completed`: intentionally ignored.
- `session-created`, `session-updated`: used only to refresh the session cache.

## Example segments (built after go-live)

- Checked in to RA Vinyasa at least once in the last 90 days: `Session Checked In` where `session_name` equals "RA Vinyasa".
- First-time visitors this month: `Session Checked In` where `session_type` equals "fitness" and the profile has exactly one such event.
- Booked but did not attend: `Session No Show` at least once in the last 30 days.
