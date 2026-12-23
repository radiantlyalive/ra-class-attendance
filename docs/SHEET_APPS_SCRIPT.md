# Feedback to the sheet through Google Apps Script (no Google key)

Why: Google blocks service account keys in this organisation, so the Worker cannot write to the sheet with the Sheets API. An Apps Script web app runs as the sheet's owner and needs no key. The Worker posts each answer to it the moment it is submitted. The code is in `apps-script/Code.gs`.

## How it works

```mermaid
sequenceDiagram
    participant G as Guest
    participant W as Worker
    participant K as KV
    participant A as Apps Script web app
    participant S as Sheet tab Feedback

    G->>W: Submits the form
    W->>K: Saves feedback:<bookingId> (source of truth)
    W->>A: POST { key, values: [row] }
    A->>A: Checks the shared key, ignores a booking id already in the sheet
    A->>S: Adds the row
    A-->>W: { ok: true }
    Note over W,K: If the script refuses or is down, the booking is queued in fbpending and the 30-minute cron retries it. A retry never adds a duplicate row.
```

- The shared password is never in the code. In the script it is the script property `SHEET_KEY`. In the Worker it is the secret `SHEET_WEBHOOK_KEY`. The two must be the same text.
- Text that starts with `=`, `+`, `-` or `@` is stored as plain text, so a guest cannot run a formula in the sheet.
- The web app address is public by design (Apps Script needs "Anyone"), so the shared password is what protects it. Use a long random one.

## Setup (once, about 10 minutes)

1. Open the Google Sheet "RA Feedback". Check the first tab is named exactly `Feedback`.
2. Extensions, then Apps Script. Delete the sample code and paste the content of `apps-script/Code.gs`. Save.
3. In Apps Script, open Project settings (the gear), then Script properties, then Add script property: name `SHEET_KEY`, value a long random password (40 or more characters). Save. Keep a copy in your password manager.
4. Deploy, then New deployment, type Web app. Execute as: Me. Who has access: Anyone. Press Deploy and allow the permissions when Google asks. Copy the Web app URL (it ends in `/exec`).
5. In Cloudflare, Workers and Pages, `ra-class-attendance` (not another Worker), Settings, Variables and Secrets, add two secrets and deploy:
   - `SHEET_WEBHOOK_URL`: the Web app URL.
   - `SHEET_WEBHOOK_KEY`: the same password as `SHEET_KEY`.
6. Test: open the test link (`/feedback/test-link?key=...`), send an answer, and check that a row appears in the `Feedback` tab with class "TEST class (not a real booking)". Delete the test row afterwards.

## If you change the script later

Deploy, then Manage deployments, edit the existing deployment and pick "New version". A brand-new deployment gets a new address and the Worker secret would need updating.

## Fixing problems

| Sign | Likely cause |
|---|---|
| No row appears, log line `feedback_sheet_failed` with `sheet_webhook_rejected` | The two passwords differ, or the tab is not named `Feedback`. |
| `sheet_webhook_401` or `403` | The web app is not set to "Anyone", or it was not authorised. Redeploy. |
| `sheet_webhook_404` | The address in `SHEET_WEBHOOK_URL` is wrong or an old deployment was removed. |
| Rows wait | They are queued (`fbpending:<id>`) and retried every 30 minutes. The answer itself is always safe in the Worker. |

## Low-score alert email (added 2026-12-23)

The same script can email Viva when a guest rates anything 1 or 2. Full description in `docs/LOW_FEEDBACK_ALERT.md`. To enable it:

1. Paste the new `apps-script/Code.gs` over the old code (it adds an `alert_` function) and save.
2. Project settings, Script properties, add `ALERT_EMAIL` with Viva's address (several addresses can be separated with commas).
3. Deploy, Manage deployments, edit the existing deployment, Version: New version, Deploy. The web app address stays the same. Google may ask to allow sending email.
4. Nothing changes until the Worker variable `LOW_FEEDBACK_ALERT` is set to `email` or `true` and the Worker is deployed. The script remembers the last 300 booking ids it has alerted, so a retry never emails twice.

