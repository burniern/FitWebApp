import { afterEach, describe, expect, it } from 'vitest';
import type { HealthResponse } from '../../shared/types';
import { makeApp, type TestContext } from './helpers';

let ctx: TestContext;
afterEach(async () => {
  await ctx.app.close();
});

describe('GET /api/health', () => {
  it('répond sans authentification', async () => {
    ctx = await makeApp();
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json<HealthResponse>()).toEqual({
      ok: true,
      version: '9.9.9-test',
      aiEnabled: false,
      exerciseImages: { total: 0, downloaded: 0, status: 'idle' },
    });
  });

  it('aiEnabled vrai si une clé API est configurée', async () => {
    ctx = await makeApp({ anthropicApiKey: 'sk-test' });
    const res = await ctx.app.inject({ method: 'GET', url: '/api/health' });
    expect(res.json<HealthResponse>().aiEnabled).toBe(true);
  });
});
