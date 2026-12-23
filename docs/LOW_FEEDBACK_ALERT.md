# Low-score alert (built 2026-12-23, OFF until switched on)

When a guest gives **any rating of 1 or 2 out of 5**, or **a rating of 3 together with a written comment**, in the feedback form, Viva gets an email to follow up: reach out, offer a conversation and a complimentary class, and talk to the people named. Rule and channels decided by Haidar on 2026-12-23 (any single rating of 1 or 2; later the same day, a 3 with a comment too; email and Klaviyo event). The Worker cannot judge whether a comment is critical, so every 3 with any written comment alerts and the email says "it may be critical, please read and decide". A 3 with no comment does not alert. A 1 or 2 always wins: its email lists only the 1s and 2s.

## What happens

```mermaid
flowchart TD
    A["Guest sends the feedback form"] --> B["Worker saves the answer in KV and the sheet<br/>(unchanged)"]
    B --> C{"LOW_FEEDBACK_ALERT"}
    C -- "off" --> Z["Nothing more"]
    C -- "log" --> L["Log ids and counts only"]
    C -- "email or true" --> D{"Any 1 or 2, or a 3 with a comment?"}
    D -- "no" --> Z
    D -- "yes" --> E["Look up the guest in Momence<br/>(name, email, phone)"]
    E --> F["Apps Script emails Viva<br/>who, class, teacher, low ratings, comments, next steps"]
    E --> G{"Mode true?"}
    G -- "yes" --> H["Klaviyo event Low Feedback Alert<br/>on the guest profile"]
    F --> I{"Failed?"}
    H --> I
    I -- "yes" --> J["Queued in KV, the 30-minute cron retries<br/>(done flags: never twice)"]
```

- **The guest's thank-you page never depends on the alert.** Any failure is logged and queued.
- **The email** (plain text, no emojis) holds: guest name, email and phone from Momence, class, teacher and Bali time, the low ratings with their question wording, all ratings, the guest's written comments word for word, who to talk to (the teacher when teacher or teaching is low, reception or the RA team when those are low), and suggested next steps: write personally within 24 hours, invite a short call or coffee, consider a complimentary class, speak with the people named privately and fairly. The full answer stays in the RA Feedback sheet.
- **The Klaviyo event** `Low Feedback Alert` carries ids, class, teacher, `alert_kind` (`low` or `comment`), `lowest_rating`, `low_ratings` (for example `teacher:1`), `concerns`, `mentions_teacher` and `has_comment`. **No comment text.** It has no `$do_not_trigger_flows` or test fields and uses `unique_id low_feedback:<bookingId>`. No flow uses it yet: a later flow could send a personal offer, but that needs Haidar's yes to create it.
- **Logs** hold booking, session and member ids, counts and the kind of concern only. Never names, emails, phone numbers or comments.
- The test link (member 0) gets the email without contact details and no Klaviyo event.

## Switch

`LOW_FEEDBACK_ALERT` in `wrangler.jsonc`: `"true"` email and event, `"email"` email only, `"log"` log only, anything else off. It is **"email"** in production since 2026-12-23 (version `fe6a30cd`): email to Viva only, no Klaviyo event yet.

## To switch on (each needs its own yes)

1. **Haidar:** update the Apps Script (`apps-script/Code.gs`, new `alert_` function), add the script property `ALERT_EMAIL` (Viva's address), and publish a **new version** of the web app deployment. The existing address and `SHEET_KEY` stay the same.
2. **Haidar:** a test: Claude deploys with `"log"` or `"email"` (needs his yes), then the test link with a rating of 1 shows an email in Viva's inbox. Delete the TEST sheet row afterwards.
3. **Rafa:** approves the event name `Low Feedback Alert` (the name is in `src/events.ts`, one line) before `"true"`.
4. **Haidar:** yes to `"true"`.

The email is sent from the Google account that owns the script, with the sender name "RA feedback alert". Google's daily mail limit for scripts is far above what low scores will need.

## Open for Viva and Haidar

- Who is the backup if Viva is away? (One address in `ALERT_EMAIL` today; a comma separated list also works.)
- Whether a complimentary class should be offered every time or at Viva's discretion. The email says "consider".
- Whether the 3-with-a-comment rule alerts too often (every 3 with any comment alerts, even a friendly one). If so, a keyword filter can be added.
