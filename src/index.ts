import type { Env } from './env';
import { handleFeedback, handleTestLink } from './feedback/handler';
import { flushPendingLowFeedback } from './feedback/lowscore';
import { flushPendingFeedback } from './feedback/sheets';
import { sendPostClassFollowUps } from './handlers/followup';
import { markDeliveredRadiantDay } from './handlers/radiantday';
import { processWebhook } from './handlers/process';
import { reconcileRecentSessions } from './handlers/reconcile';
import { log } from './lib/log';
import { parseWebhook } from './momence/webhook';

const SEEN_TTL_SECONDS = 7 * 24 * 3600;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/health') {
      return Response.json({ ok: true, dryRun: env.DRY_RUN === 'true' });
    }

    if (url.pathname === '/feedback/test-link') return handleTestLink(request, env);
    if (url.pathname === '/feedback') return handleFeedback(request, env);

    if (request.method === 'POST' && url.pathname === '/webhooks/momence') {
      const raw = await request.text();
      const parsed = await parseWebhook(env, raw, request.headers);
      if (!parsed.ok) {
        log('warn', 'webhook_rejected', { reason: parsed.reason });
        return new Response(parsed.reason, { status: parsed.status });
      }
      const wh = parsed.webhook;

      // De-duplicate retries. Marked seen only after success, so a failed attempt can be retried.
      const seenKey = wh.requestId ? `seen:${wh.requestId}` : null;
      if (seenKey && (await env.STATE.get(seenKey))) return new Response('duplicate', { status: 200 });

      try {
        const outcome = await processWebhook(env, wh);
        if (seenKey) await env.STATE.put(seenKey, '1', { expirationTtl: SEEN_TTL_SECONDS });
        log('info', 'webhook_processed', { event: wh.event, outcome });
        return new Response(outcome, { status: 200 });
      } catch (e) {
        log('error', 'webhook_failed', { event: wh.event, error: e instanceof Error ? e.message : 'unknown' });
        return new Response('retry', { status: 500 });
      }
    }

    return new Response('not found', { status: 404 });
  },

  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(reconcileRecentSessions(env));
    ctx.waitUntil(markDeliveredRadiantDay(env).catch((e) => log('error', 'radiant_day_poll_crashed', { error: e instanceof Error ? e.message : 'unknown' })));
    ctx.waitUntil(flushPendingFeedback(env).catch((e) => log('error', 'feedback_flush_failed', { error: e instanceof Error ? e.message : 'unknown' })));
    ctx.waitUntil(flushPendingLowFeedback(env).catch((e) => log('error', 'low_feedback_flush_failed', { error: e instanceof Error ? e.message : 'unknown' })));
    ctx.waitUntil(
      sendPostClassFollowUps(env).catch((e) => log('error', 'followup_failed', { error: e instanceof Error ? e.message : 'unknown' })),
    );
  },
} satisfies ExportedHandler<Env>;
