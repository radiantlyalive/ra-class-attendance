# CLAUDE.md: ra-momence-klaviyo-worker

Project: Cloudflare Worker that sends Momence API v2 activity to Klaviyo for Radiantly Alive (RA), a yoga studio and teacher training school in Ubud, Bali. Stack: Squarespace 7.1, Klaviyo, Momence (booking), Zapier (not used here), GTM and GA4.

Start by reading `PLAN.md`. It lists verified facts, open gaps and phases.

## People

- Rafael (Rafa): owner and creative director. The only approver for structural decisions: event names, pricing, page architecture, dates, and any conflict between documents.
- Haidar: your user for this work. Short and direct. Completed items first, blockers flagged plainly, no over-explaining.
- Eder executes. Wira does visual assets. Abe built the existing booking engine.

## Working rules

1. Surface decisions, do not make them on Rafa's behalf. The open ones are D1 to D5 in `PLAN.md`.
2. When two sources disagree (docs versus a real response, docs versus another doc), flag it and stop. Do not pick the more plausible one.
3. Write one block, read it back, then continue. No batch writes.
4. Never deploy, never set `DRY_RUN` to `"false"`, never create or modify Klaviyo lists, flows or campaigns, and never touch Momence settings without an explicit yes for that specific action. Save and publish are separate confirmations.
5. Secrets never go in code, logs, commits, chat or `wrangler.jsonc`. They live in Cloudflare secrets and a git-ignored `.dev.vars`. Do not ask Haidar to paste a secret into chat.
6. Never log emails, names or phone numbers. Log ids only (see `src/lib/log.ts`).
7. The Worker must never subscribe anyone to marketing. Adding to a list is not consent (D4).
8. Verify against real data before trusting the docs. Several response shapes are unconfirmed (gaps G1 to G9).
9. Keep it simple. No framework unless it earns its place. Keep `src/events.ts` as the single place metric names live.
10. No em dashes in visitor-facing copy (this project has none). Em dashes are allowed only inside code comments, and this repo avoids them anyway. No emojis, no hashtags.

## Klaviyo conventions (RA)

- Flows fire only on new events and never backfill.
- Events sent through the API land on the API integration. Test events made through other connections create different metric ids, so build flows on the real metric.
- Real events must not carry `$do_not_trigger_flows`, `test` or `note` fields.
- Use a unique id per event (`<event>:<bookingId>`) so retries do not double count.
- Times: Bali time (WITA, UTC+8) for anything people read.

## Commands

```
npm install
npm run typecheck
npm test
npx wrangler dev          # local, uses .dev.vars
npx wrangler deploy --dry-run --outdir dist   # build check only
```

## Definition of done for any change

- `npm run typecheck` and `npm test` are green.
- New behaviour has a test, ideally built from a real captured sample.
- `PLAN.md` gaps table is updated when a gap closes.
- Report what changed in two lines, then what needs a decision.
