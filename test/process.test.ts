import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { processWebhook } from '../src/handlers/process';

describe('processWebhook profile events', () => {
  const wh = { event: 'member-assigned', timestamp: 't', requestId: null, payload: { email: 'a@b.co', firstName: 'A', lastName: 'B' } };

  it('reports dry_run, not sent, when DRY_RUN is true', async () => {
    expect(await processWebhook({ DRY_RUN: 'true' } as unknown as Env, wh)).toBe('dry_run');
  });
  it('skips a member-assigned event with no email', async () => {
    expect(await processWebhook({ DRY_RUN: 'true' } as unknown as Env, { ...wh, payload: {} })).toBe('skipped');
  });
});
