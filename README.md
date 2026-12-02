# ra-momence-klaviyo-worker

Cloudflare Worker that receives Momence API v2 outgoing webhooks and sends the activity to Klaviyo as events, profile updates and per-class lists.

Status: scaffold only, `DRY_RUN=true`, not deployed.

- `PLAN.md`: architecture, verified facts, open gaps, decisions for Rafa, phases.
- `CLAUDE.md`: working rules for any Claude Code session in this repo.
- `docs/EVENT_MAP.md`: the proposed Klaviyo event names and properties.

```
npm install
npm run typecheck
npm test
```

Secrets are never committed. See `.dev.vars.example` for the names.
