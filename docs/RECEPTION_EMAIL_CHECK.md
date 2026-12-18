# Reception: check the email address of every new guest

Why this matters: from 9 to 19 December the post-class email bounced for 85 of 617 recipients (13.8%). 95% of those were Gmail addresses that do not exist, and 84% belong to guests whose profile was created the same day as their first booking. A guest with a wrong address never gets the thank-you or the feedback form, and a bounce rate this high can hurt delivery of all Radiantly Alive email.

## At registration or first check-in (about 20 seconds)

1. Ask the guest to say or type their email. Do not copy it from a screenshot or guess it from their name.
2. Read it back, letter by letter, including the part after the @.
3. Watch for the usual slips: a dropped or swapped letter in the name, a missing dot, `gmial.com`, `gmail.con`, `hotmal.com`, a name run together (`firstnamelastname`) that the guest does not actually use.
4. In Momence, open the guest and fix the email there. The fix reaches Klaviyo through Momence.

## Fixing the guests who already bounced

1. Open the Google Sheet "RA Feedback", tab `Bounced emails`. Each row is one guest whose email bounced: name, last class, date, and why.
2. Find the guest in Momence by name. If you can, ask them or check the booking for the right address.
3. Write the correct address in `corrected_email`, update it in Momence, and put the date in `fixed_in_momence`.
4. Leave `Soft` bounces (mailbox full, temporarily unavailable) for now: they often work next time.

The tab is refreshed automatically once the daily task is switched on (see `docs/JOURNEY.md`). New rows are added at the bottom, and columns I and J are never overwritten.

## What happens after a fix (not yet verified)

A corrected address becomes a new profile in Klaviyo. The post-class flow only emails profiles that are subscribed to email marketing, and the subscription at booking comes from the Klaviyo form `TnVzv8`, not from the Worker. So a corrected address may not receive the follow-up email until that form (or a person) subscribes it. Check one corrected guest in Klaviyo after the first fixes.

## Privacy

The sheet holds guests' names and email addresses. Share it only with the team who need it.
