# Feedback playbook: getting more guests to answer

Goal: more guests open the post-class email and answer the form, and the team can read the answers without effort. Numbers below are from Klaviyo flow `SSy4dx` and the Worker.

## Baseline before the 2026-12-18 changes (9 to 19 December)

| Measure | Value |
|---|---|
| Emails sent | 617 |
| Delivered | 532 |
| Bounced | 85 (13.8%) |
| Opened | 44 (8.3% of sent) |
| Clicked | 9 (1.7%) |
| Feedback answers stored | 9 (about 1.5% of emails sent) |

## What changed on 2026-12-18

| Where | Before | After |
|---|---|---|
| Subject | How do you feel after class? | Two minutes: how was your class? |
| Preview text | Two minutes, tell us how it was. | Seven quick ratings and an optional note. It helps us improve. |
| Email body | Generic thank-you, then the button. | Names the class and teacher ("Thank you for coming to RA Vinyasa with Zara Miranda"), says it takes two minutes and every question is optional, then the button. The schedule link moved under the button. |
| Template | `SfwZAU` | v2 `SEnbAi` (the flow sends its own copy, `UQwAHA`) |

To roll back: in the flow email set the subject back, and point the email at the template "RA Post-Class Thank You (draft)" (`SfwZAU`).

## What reception and teachers can do (no system change needed)

- **Reception:** check every new guest's email (`docs/RECEPTION_EMAIL_CHECK.md`). Until the address is right, nothing else matters.
- **Teachers, at the end of class (say it in your own words):** "You will get a short email from us in about an hour. Two minutes, every question is optional. Tell us how it was, and say something to me directly if you like."
- **Studio:** nothing else is needed on site. A shared QR code is not possible, because each form link is private to one booking.

## How to read the results

- **Answers:** Google Sheet "RA Feedback", tab `Feedback`. Updated automatically by the daily task once its connectors are switched on, otherwise ask Claude to "update the sheet".
- **Email performance:** Klaviyo, Flows, "RA Post-Class Thank You", Analytics. Compare opens, clicks and bounces with the baseline above.
- **Review date:** compare the 7 days from 2026-12-19 with the baseline on 2026-12-26.

## Ideas not done yet (each needs a decision)

- A reminder after about 3 days to guests who have not answered. It needs the Worker to tell Klaviyo when someone answers, which means storing the guest's email with the answer. That is a privacy decision for Rafa.
- Putting the first rating inside the email as clickable stars, so one tap starts the answer.
