# ra-class-attendance

Cloudflare Worker for Radiantly Alive (RA). It receives Momence API v2 outgoing webhooks and sends the activity to Klaviyo as events, profile updates and per-class lists, so segments and flows can be built from real attendance data.

Status: LIVE since 2026-12-02 (`DRY_RUN="false"`): Momence activity is sent to Klaviyo as events. No one is subscribed to marketing. Typechecks, 32 tests pass. Real Momence webhooks are arriving and processing in dry run; signature scheme (G1) is the main open item. Current status and next steps are at the top and bottom of `PLAN.md`.

## Where things are

| Path | What it is |
|---|---|
| `PLAN.md` | Architecture, verified API facts, open gaps, schema conflicts and how they were decided, decisions for Rafa, phases. Start here. |
| `CLAUDE.md` | Working rules for any Claude Code session in this repo. |
| `docs/EVENT_MAP.md` | Klaviyo event names and properties (D1, approved by Rafa). |
| `docs/CLASS_LISTS.md` | Proposed class list allowlist (D2), waiting for Rafa's sign-off. |
| `src/index.ts` | Worker entry: `/webhooks/momence` route and the cron trigger. |
| `src/events.ts` | The single place Klaviyo metric names live. |
| `src/handlers/process.ts` | Turns a verified webhook into Klaviyo calls. |
| `src/handlers/reconcile.ts` | Cron safety net. Not implemented yet (phase 3). |
| `src/momence/` | Webhook parsing and verification, API client, response readers (`shape.ts`). |
| `src/klaviyo/` | Klaviyo client and class-list resolution. |
| `src/lib/` | Logging (ids only, never emails, names or phones) and text helpers. |
| `test/` | Vitest unit tests. |
| `wrangler.jsonc` | Worker config. No secrets in it. |
| `.dev.vars.example` | Names of the secrets. Copy to `.dev.vars` for local runs. |

## Commands

```
npm install
npm run typecheck
npm test
npx wrangler dev                              # local, uses .dev.vars
npx wrangler deploy --dry-run --outdir dist   # build check only
```

## Rules in one place

- Do not deploy and do not set `DRY_RUN` to `"false"` without an explicit yes for that step.
- Secrets live in Cloudflare secrets and a git-ignored `.dev.vars`. Never in code, logs, commits, chat or `wrangler.jsonc`.
- The Worker never subscribes anyone to marketing.
- Decisions D1 to D5 in `PLAN.md` belong to Rafa.

Full rules are in `CLAUDE.md`.
